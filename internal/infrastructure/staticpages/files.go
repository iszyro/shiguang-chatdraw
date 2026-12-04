// Package staticpages publishes complete, immutable HTML files under WebDir.
package staticpages

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
)

var uuid = regexp.MustCompile(`^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$`)

type Files struct{ directory string }

func New(webDir string) *Files { return &Files{filepath.Join(webDir, "h5", "campaigns")} }
func (f *Files) path(id string) (string, error) {
	if !uuid.MatchString(id) {
		return "", fmt.Errorf("invalid campaign file ID")
	}
	return filepath.Join(f.directory, id+".html"), nil
}
func (f *Files) Exists(id string) (bool, error) {
	path, err := f.path(id)
	if err != nil {
		return false, err
	}
	_, err = os.Stat(path)
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	return err == nil, err
}
func (f *Files) Remove(id string) error {
	path, err := f.path(id)
	if err != nil {
		return err
	}
	err = os.Remove(path)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	return err
}

// Write stages and syncs a complete file, then atomically links it into place.
// Existing pages are never overwritten. Call the finalizer once: true keeps the
// published file, false rolls it back. Both release the hidden staging link.
func (f *Files) Write(ctx context.Context, id, html string) (func(bool) error, error) {
	path, err := f.path(id)
	if err != nil {
		return nil, err
	}
	if err = ctx.Err(); err != nil {
		return nil, err
	}
	if err = os.MkdirAll(f.directory, 0755); err != nil {
		return nil, err
	}
	stage, err := os.CreateTemp(f.directory, ".stage-*")
	if err != nil {
		return nil, err
	}
	keepStage := false
	defer func() {
		if !keepStage {
			os.Remove(stage.Name())
		}
	}()
	defer stage.Close()
	if _, err = stage.WriteString(html); err != nil {
		return nil, err
	}
	if err = stage.Chmod(0644); err != nil {
		return nil, err
	}
	if err = stage.Sync(); err != nil {
		return nil, err
	}
	if err = stage.Close(); err != nil {
		return nil, err
	}
	if err = ctx.Err(); err != nil {
		return nil, err
	}
	if err = os.Link(stage.Name(), path); err != nil {
		return nil, err
	}
	dir, err := os.Open(f.directory)
	if err == nil {
		err = dir.Sync()
		dir.Close()
	}
	if err != nil {
		os.Remove(path)
		return nil, err
	}
	published, err := os.Stat(path)
	if err != nil {
		os.Remove(path)
		return nil, err
	}
	keepStage = true // Pins this inode until the publication outcome is known.
	return func(keep bool) error {
		defer os.Remove(stage.Name())
		if keep {
			return nil
		}
		current, e := os.Stat(path)
		if errors.Is(e, os.ErrNotExist) {
			return nil
		}
		if e != nil {
			return e
		}
		if !os.SameFile(published, current) {
			return nil
		}
		return os.Remove(path)
	}, nil
}

package staticpages

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

const testID = "544925a7-e810-48bd-ae07-984a754ab552"

func TestAtomicFilesAndCleanup(t *testing.T) {
	dir := t.TempDir()
	files := New(dir)
	undo, err := files.Write(context.Background(), testID, "<html>first</html>")
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(dir, "h5", "campaigns", testID+".html")
	if data, e := os.ReadFile(path); e != nil || string(data) != "<html>first</html>" {
		t.Fatal("wrong published file", e)
	}
	if _, err = files.Write(context.Background(), testID, "changed"); !os.IsExist(err) {
		t.Fatal("overwrote immutable file", err)
	}
	if err = undo(false); err != nil {
		t.Fatal(err)
	}
	if found, err := files.Exists(testID); err != nil || found {
		t.Fatal("rollback left public file", err)
	}
	entries, err := os.ReadDir(filepath.Dir(path))
	if err != nil || len(entries) != 0 {
		t.Fatal("temporary files leaked", err)
	}
	if _, err = files.Write(context.Background(), "../../index", "bad"); err == nil {
		t.Fatal("unsafe path accepted")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err = files.Write(ctx, testID, "cancelled"); err == nil {
		t.Fatal("cancelled write accepted")
	}
}

func TestOldRollbackNeverRemovesRetriedPublication(t *testing.T) {
	f := New(t.TempDir())
	undo, err := f.Write(context.Background(), testID, "first")
	if err != nil {
		t.Fatal(err)
	}
	if err = f.Remove(testID); err != nil {
		t.Fatal(err)
	}
	if _, err = f.Write(context.Background(), testID, "retry"); err != nil {
		t.Fatal(err)
	}
	if err = undo(false); err != nil {
		t.Fatal(err)
	}
	path, _ := f.path(testID)
	data, err := os.ReadFile(path)
	if err != nil || string(data) != "retry" {
		t.Fatal("old rollback removed new file", err)
	}
}

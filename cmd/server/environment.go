package main

import (
	"fmt"
	"os"
	"reflect"
	"strconv"
	"strings"
)

// loadEnvironment loads tagged fields, including nested structs. Empty values
// use the default tag.
func loadEnvironment(target any) error {
	value := reflect.ValueOf(target)
	if value.Kind() != reflect.Pointer || value.IsNil() || value.Elem().Kind() != reflect.Struct {
		return fmt.Errorf("environment target must be a non-nil pointer to a struct")
	}
	return loadEnvironmentFields(value.Elem())
}

func loadEnvironmentFields(value reflect.Value) error {
	for i := 0; i < value.NumField(); i++ {
		field, definition := value.Field(i), value.Type().Field(i)
		if definition.PkgPath != "" {
			continue
		}
		if field.Kind() == reflect.Struct {
			if err := loadEnvironmentFields(field); err != nil {
				return err
			}
			continue
		}
		key := definition.Tag.Get("env")
		if key == "" || key == "-" {
			continue
		}
		raw := os.Getenv(key)
		if raw == "" {
			raw = definition.Tag.Get("default")
		}
		if raw == "" && definition.Tag.Get("required") == "true" {
			return fmt.Errorf("%s is required", key)
		}
		if err := setEnvironmentField(field, definition, raw); err != nil {
			return fmt.Errorf("%s: %w", key, err)
		}
	}
	return nil
}

func setEnvironmentField(field reflect.Value, definition reflect.StructField, raw string) error {
	switch field.Kind() {
	case reflect.String:
		if tag := definition.Tag.Get("minLength"); tag != "" {
			minimum, err := strconv.Atoi(tag)
			if err != nil {
				return fmt.Errorf("invalid minLength tag")
			}
			if len(raw) < minimum {
				return fmt.Errorf("must contain at least %d bytes", minimum)
			}
		}
		field.SetString(raw)
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64:
		n, err := strconv.ParseInt(raw, 10, field.Type().Bits())
		if err != nil {
			return fmt.Errorf("expected a %d-bit integer", field.Type().Bits())
		}
		for _, bound := range []string{"min", "max"} {
			if tag := definition.Tag.Get(bound); tag != "" {
				limit, err := strconv.ParseInt(tag, 10, 64)
				if err != nil {
					return fmt.Errorf("invalid %s tag", bound)
				}
				if (bound == "min" && n < limit) || (bound == "max" && n > limit) {
					return fmt.Errorf("must satisfy %s=%d", bound, limit)
				}
			}
		}
		field.SetInt(n)
	case reflect.Bool:
		switch strings.ToLower(raw) {
		case "", "false", "0":
			field.SetBool(false)
		case "true", "1":
			field.SetBool(true)
		default:
			return fmt.Errorf("expected true or false")
		}
	default:
		return fmt.Errorf("unsupported environment field type %s", field.Type())
	}
	return nil
}

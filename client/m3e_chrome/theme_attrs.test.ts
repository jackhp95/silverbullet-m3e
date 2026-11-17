import { expect, test } from "vitest";
import {
  pinThemeAttributes,
  THEME_MOTION,
  THEME_VARIANT,
} from "./theme_attrs.ts";

test("pins variant and motion as attributes", () => {
  const attrs = new Map<string, string>();
  pinThemeAttributes({
    setAttribute: (k: string, v: string) => void attrs.set(k, v),
  } as unknown as Element);
  expect(Object.fromEntries(attrs)).toEqual({
    variant: THEME_VARIANT,
    motion: THEME_MOTION,
  });
  expect(THEME_VARIANT).toBe("neutral");
  expect(THEME_MOTION).toBe("standard");
});

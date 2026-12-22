import { z } from "zod/mini";

export const bounded = (max: number) =>
  z.string().check(
    z.trim(),
    z.maxLength(max),
    z.refine((value) => !value.includes("\0")),
  );
export const item = (max: number) => bounded(max).check(z.minLength(1));

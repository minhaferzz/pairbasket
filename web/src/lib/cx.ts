/** Joins class names, skipping empty ones: cx('a', on && 'b', className). */
export function cx(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}

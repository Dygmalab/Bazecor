/**
 * Quotes one argument for the Exec key of a .desktop file — the program path
 * included, which follows the same rules as any other argument.
 *
 * Left bare, an argument ends at its first space, so a program that lives under
 * a directory with a space in its name gives an entry that launches nothing.
 * The Desktop Entry Specification's fix is to wrap the argument in double
 * quotes and put a backslash before each of the four characters that stay
 * special inside them: the double quote, the backtick, the dollar sign and the
 * backslash itself.
 *
 * Two more layers sit on top of that, because of how the line is read back:
 *  - Exec is a "string" value, and those have their own backslash escapes that
 *    are undone before the quoting is looked at. Every backslash therefore has
 *    to be written twice, which is why a literal backslash ends up as four and
 *    a literal dollar sign as \\$.
 *  - A percent sign starts a field code (%f, %U, ...), so a literal one is %%.
 *
 * https://specifications.freedesktop.org/desktop-entry-spec/latest/exec-variables.html
 */
export function quoteDesktopExecArg(arg: string): string {
  const quoted = arg.replace(/["`$\\]/g, "\\$&");
  return `"${quoted.replace(/\\/g, "\\\\").replace(/%/g, "%%")}"`;
}

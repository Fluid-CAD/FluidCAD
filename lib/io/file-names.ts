/**
 * The names of files written as one set, such as a model's flat patterns:
 * no two of them may share one, or the last written replaces the others.
 */
export class FileNames {
  /**
   * `wanted` — a name for each file of a set, in order — with no name twice.
   * A name one file asks for is kept as it is. Of the files that ask for the
   * same one, the first keeps it and each other takes a number: `numbered`
   * of the name and 2, 3, … (`plate-2`), the first that no file has or asks
   * for, so a numbered name never takes that of a file further on (`plate`,
   * `plate`, `plate-2` are `plate`, `plate-3`, `plate-2`). Names are told
   * apart case aside, as macOS and Windows do. The same list always gives
   * the same names.
   */
  static distinct(wanted: readonly string[], numbered: (name: string, n: number) => string = (name, n) => `${name}-${n}`): string[] {
    const taken = new Set(wanted.map(name => name.toLowerCase()));
    // The number the next file that asks for a name tries first.
    const next = new Map<string, number>();
    return wanted.map(name => {
      const key = name.toLowerCase();
      let n = next.get(key);
      if (n === undefined) {
        next.set(key, 2);
        return name;
      }
      let own = numbered(name, n);
      while (taken.has(own.toLowerCase())) {
        own = numbered(name, ++n);
      }
      taken.add(own.toLowerCase());
      next.set(key, n + 1);
      return own;
    });
  }
}

export function tooThin(value) {
  if (value < 2) {
    throw new Error(`A wall of ${value} mm is too thin.`);
  }
  return value;
}

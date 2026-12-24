// The kernel is served as it is: its threads load their own script by URL.
export default async function init(options) {
  const { default: load } = await import(new URL('/ocjs/index.js', location.origin).href);
  return load(options);
}

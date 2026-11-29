/**
 * Workers started from the site's own files would get their Content-Security-Policy from the
 * file's response headers, and GitHub Pages sends none, so they'd run with no policy at all. A
 * worker started from a `blob:` URL inherits the page's policy instead. So each worker starts
 * from a one-line blob module that imports the real worker file by its absolute URL: the code is
 * the same, and every request it makes is held to the page's `connect-src 'self'`.
 *
 * Inside the worker, `self.location` is the blob URL, which can't resolve relative paths: the
 * worker resolves its own URLs against `import.meta.url` (see worker.ts).
 */
export function cspWorkerUrl(file: string): string {
  const href = new URL(file, window.location.href).href;
  return URL.createObjectURL(new Blob([`import ${JSON.stringify(href)};\n`], { type: "text/javascript" }));
}

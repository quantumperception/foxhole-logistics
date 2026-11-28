// URL of a file in public/, honouring the site's base path (GitHub Pages serves the app
// under /<repo>/). Works in the main thread and in workers.

export function assetUrl(path: string): string {
  return `${import.meta.env.BASE_URL}${path.replace(/^\//, '')}`
}

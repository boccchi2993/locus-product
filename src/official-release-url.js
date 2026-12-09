export const OFFICIAL_RELEASE_BASE = 'https://github.com/boccchi2993/locus-example-capabilities/releases/download/';
const RELEASE_PATH = /^([a-z0-9]+(?:-[a-z0-9]+)*)(?:%40|@)(\d+\.\d+\.\d+)\/\1-\2\.locus$/;

export function isOfficialCapabilityDownload(url) {
  return typeof url === 'string' && url.startsWith(OFFICIAL_RELEASE_BASE)
    && RELEASE_PATH.test(url.slice(OFFICIAL_RELEASE_BASE.length));
}

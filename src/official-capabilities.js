const CATALOG_URL = 'https://raw.githubusercontent.com/boccchi2993/locus-example-capabilities/79ace33c7ed5916c3ea91ba4df8d0d987f76b217/catalog.json';
const RELEASE_BASE = 'https://github.com/boccchi2993/locus-example-capabilities/releases/download/';
const RELEASE_PATH = /^([a-z0-9]+(?:-[a-z0-9]+)*)(?:%40|@)(\d+\.\d+\.\d+)\/\1-\2\.locus$/;

export function isOfficialCapabilityDownload(url) {
  return typeof url === 'string' && url.startsWith(RELEASE_BASE)
    && RELEASE_PATH.test(url.slice(RELEASE_BASE.length));
}

export function parseOfficialCapabilityCatalog(value) {
  if (!Array.isArray(value) || !value.length) throw new Error('The official capability catalog is empty or invalid.');
  const ids = new Set();
  return value.map((entry) => {
    const { id, version, name, summary, downloadUrl, sha256 } = entry || {};
    if (typeof id !== 'string' || typeof version !== 'string'
      || !isOfficialCapabilityDownload(downloadUrl)
      || downloadUrl !== RELEASE_BASE + id + '%40' + version + '/' + id + '-' + version + '.locus'
      || typeof name !== 'string' || !name.trim()
      || typeof summary !== 'string' || !summary.trim()
      || typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)
      || ids.has(id)) {
      throw new Error('The official capability catalog contains an invalid entry.');
    }
    ids.add(id);
    return { id, version, name, summary, downloadUrl, sha256 };
  });
}

let catalogRequest;
export function loadOfficialCapabilityCatalog() {
  catalogRequest ||= (async () => {
    const response = await fetch(CATALOG_URL, {
      credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error('Could not load the official capability catalog.');
    return parseOfficialCapabilityCatalog(await response.json());
  })().catch((error) => {
    catalogRequest = undefined;
    throw error;
  });
  return catalogRequest;
}

export async function downloadOfficialCapability(entry) {
  if (!isOfficialCapabilityDownload(entry.downloadUrl)) throw new Error('Invalid official capability URL.');
  // GitHub Release assets do not provide browser CORS headers. Use the
  // existing bounded GET relay without forwarding any browser credentials.
  const response = await fetch('/fetch?url=' + encodeURIComponent(entry.downloadUrl), {
    credentials: 'omit', signal: AbortSignal.timeout(35000),
  });
  if (response.status === 404) throw new Error('This release asset is currently unavailable.');
  if (!response.ok) throw new Error('Could not download ' + entry.name + ' (HTTP ' + response.status + ').');
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const sha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (sha256 !== entry.sha256) throw new Error('The download did not match the official SHA-256 checksum.');
  return bytes;
}

import { isOfficialCapabilityDownload, OFFICIAL_RELEASE_BASE } from './official-release-url.js';

export { isOfficialCapabilityDownload } from './official-release-url.js';

const CATALOG_URL = 'https://raw.githubusercontent.com/boccchi2993/locus-example-capabilities/79ace33c7ed5916c3ea91ba4df8d0d987f76b217/catalog.json';
const DOWNLOAD_TIMEOUT_MS = 130000; // leave room for the relay's 120s deadline

export function parseOfficialCapabilityCatalog(value) {
  if (!Array.isArray(value) || !value.length) throw new Error('The official capability catalog is empty or invalid.');
  const ids = new Set();
  return value.map((entry) => {
    const { id, version, name, summary, downloadUrl, sha256 } = entry || {};
    if (typeof id !== 'string' || typeof version !== 'string'
      || !isOfficialCapabilityDownload(downloadUrl)
      || downloadUrl !== OFFICIAL_RELEASE_BASE + id + '%40' + version + '/' + id + '-' + version + '.locus'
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
  if (!isOfficialCapabilityDownload(entry.downloadUrl)) {
    throw Object.assign(new Error('Invalid official capability URL.'), { code: 'invalid_official_url' });
  }
  // GitHub Release assets do not provide browser CORS headers. Use the
  // existing bounded GET relay without forwarding any browser credentials.
  const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
  let response;
  let bytes;
  try {
    response = await fetch('/fetch?url=' + encodeURIComponent(entry.downloadUrl), { credentials: 'omit', signal });
    if (response.ok) bytes = new Uint8Array(await response.arrayBuffer());
  } catch (cause) {
    if (signal.aborted) throw downloadTimeout(entry, cause);
    throw retryableDownloadError('The download of ' + entry.name + ' was interrupted. Please retry.', cause);
  }
  if (response.status === 504) throw downloadTimeout(entry);
  if (response.status === 404) {
    throw Object.assign(new Error('This release asset is currently unavailable.'), { code: 'asset_unavailable' });
  }
  if (!response.ok) {
    const message = 'Could not download ' + entry.name + ' (HTTP ' + response.status + ').';
    if (response.status >= 500 || response.status === 429) throw retryableDownloadError(message + ' Please retry.');
    throw new Error(message);
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const sha256 = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (sha256 !== entry.sha256) {
    throw Object.assign(new Error('The download did not match the official SHA-256 checksum.'), { code: 'checksum_mismatch' });
  }
  return bytes;
}

function retryableDownloadError(message, cause) {
  return Object.assign(new Error(message, { cause }), { retryable: true });
}

function downloadTimeout(entry, cause) {
  return retryableDownloadError('The download of ' + entry.name + ' timed out. Please retry.', cause);
}

import { ValidationError } from '../domain/errors.js';

export function websiteSiteIdentity(instanceHostname: string): { siteName: string; hostname: string } {
  const hostname = `website-${instanceHostname}`;
  if (
    hostname.length > 253 ||
    hostname.split('.').some((label) => label.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(label))
  ) {
    throw new ValidationError('The linked website hostname is too long to provision');
  }
  return { siteName: hostname, hostname };
}

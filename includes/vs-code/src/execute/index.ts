import { ParsedRequest } from '../parser/types';
import type { Config } from '../config';
import type { ResponseData } from '../render';
import { executeHttpieCli } from './httpieCli';
import { executeNative } from './native';

export async function executeRequest(
  request: ParsedRequest,
  config: Config,
): Promise<ResponseData> {
  if (config.executionMode === 'httpie-cli') {
    return executeHttpieCli(request, config);
  }
  return executeNative(request, config);
}

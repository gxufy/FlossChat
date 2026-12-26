/*
 * Connected accounts whose platform turned FlossChat away, so the generator
 * offers to connect them again. Only in memory: an overlay showing one finds
 * out again by itself. The routes that write and read it may be bundled apart,
 * hence globalThis.
 */
type ConnectedPlatform = 'facebook' | 'instagram' | 'instagram viewers' | 'rumble' | 'x';

const refused = ((globalThis as Record<string, unknown>).__flosschatConnectionsRefused ??= new Set()) as Set<string>;

/** Note whether the platform still accepts what the streamer connected with. */
export function noteConnection(platform: ConnectedPlatform, id: string, works: boolean): void {
  if (works) refused.delete(`${platform}:${id}`);
  else refused.add(`${platform}:${id}`);
}

export const connectionRefused = (platform: ConnectedPlatform, id: string): boolean => refused.has(`${platform}:${id}`);

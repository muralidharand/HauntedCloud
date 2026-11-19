/** The one sticky comment: find by marker, update the oldest, create only when none exists. Never deletes. */
import { COMMENT_MARKER } from '@hauntedcloud/engine';
import type { GithubClient, GithubComment } from './github';

export type StickyResult =
  | { posted: true; action: 'created' | 'updated' | 'unchanged'; id: number }
  | { posted: false; reason: string };

const PAGE_SIZE = 100;

const statusOf = (err: unknown): number | undefined => {
  const s = (err as { status?: unknown } | null)?.status;
  return typeof s === 'number' ? s : undefined;
};

/** A marker comment starts with the marker on its first line. */
const isMarked = (c: GithubComment): boolean => c.body.split(/\r?\n/, 1)[0]?.trim() === COMMENT_MARKER;

async function allComments(client: GithubClient, pr: number): Promise<GithubComment[]> {
  const all: GithubComment[] = [];
  for (let page = 1; ; page++) {
    const batch = await client.listComments(pr, page);
    all.push(...batch);
    if (batch.length < PAGE_SIZE) return all;
  }
}

export async function upsertStickyComment(client: GithubClient, pr: number, body: string): Promise<StickyResult> {
  try {
    const marked = (await allComments(client, pr))
      .filter(isMarked)
      .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id - b.id));
    const oldest = marked[0];
    if (oldest === undefined) {
      const created = await client.createComment(pr, body);
      return { posted: true, action: 'created', id: created.id };
    }
    if (oldest.body === body) return { posted: true, action: 'unchanged', id: oldest.id };
    await client.updateComment(oldest.id, body);
    return { posted: true, action: 'updated', id: oldest.id };
  } catch (err) {
    const status = statusOf(err);
    if (status === 403 || status === 404) {
      return { posted: false, reason: `GitHub refused the comment (HTTP ${status}); the token is probably read-only, as on a pull request from a fork.` };
    }
    throw err;
  }
}

import { COMMENT_MARKER } from '@hauntedcloud/engine';
import { describe, expect, it } from 'vitest';
import { upsertStickyComment } from '../src/sticky';
import { MockClient } from './helpers';

const BODY = `${COMMENT_MARKER}\n## Attack path check\nNew body`;
const marked = (id: number, createdAt: string, extra = 'old'): { id: number; body: string; createdAt: string } => ({ id, body: `${COMMENT_MARKER}\n${extra}`, createdAt });
const other = (id: number): { id: number; body: string; createdAt: string } => ({ id, body: `just a comment ${id}`, createdAt: `2026-01-01T00:00:00Z` });

describe('upsertStickyComment', () => {
  it('first run creates one comment', async () => {
    const c = new MockClient([other(1)]);
    const r = await upsertStickyComment(c, 7, BODY);
    expect(r).toMatchObject({ posted: true, action: 'created' });
    expect(c.calls.filter((x) => x === 'create')).toHaveLength(1);
  });

  it('second run updates the same comment instead of creating another', async () => {
    const c = new MockClient();
    await upsertStickyComment(c, 7, BODY);
    const r = await upsertStickyComment(c, 7, `${BODY} changed`);
    expect(r).toMatchObject({ posted: true, action: 'updated' });
    expect(c.comments).toHaveLength(1);
    expect(c.comments[0]?.body).toContain('changed');
  });

  it('pages through 150 comments before the marker one', async () => {
    const list = Array.from({ length: 150 }, (_, i) => other(i + 1));
    list.push(marked(999, '2026-01-02T00:00:00Z'));
    const c = new MockClient(list);
    const r = await upsertStickyComment(c, 7, BODY);
    expect(r).toMatchObject({ posted: true, action: 'updated', id: 999 });
    expect(c.calls).toContain('list:2');
    expect(c.calls).not.toContain('create');
  });

  it('with two marker comments the oldest is updated and the other is untouched', async () => {
    const c = new MockClient([marked(20, '2026-01-03T00:00:00Z', 'newer'), marked(10, '2026-01-01T00:00:00Z', 'older')]);
    await upsertStickyComment(c, 7, BODY);
    expect(c.calls.filter((x) => x.startsWith('update'))).toEqual(['update:10']);
    expect(c.comments.find((x) => x.id === 20)?.body).toContain('newer');
    expect(c.comments).toHaveLength(2);
  });

  it('a 403 on create returns posted: false', async () => {
    const r = await upsertStickyComment(new MockClient([], { on: 'create', status: 403 }), 7, BODY);
    expect(r.posted).toBe(false);
  });

  it('a 403 on update returns posted: false', async () => {
    const r = await upsertStickyComment(new MockClient([marked(1, '2026-01-01T00:00:00Z')], { on: 'update', status: 403 }), 7, BODY);
    expect(r.posted).toBe(false);
  });

  it('any other error is rethrown', async () => {
    await expect(upsertStickyComment(new MockClient([], { on: 'create', status: 500 }), 7, BODY)).rejects.toThrow('HTTP 500');
  });

  it('an equal body makes no update', async () => {
    const c = new MockClient([{ id: 5, body: BODY, createdAt: '2026-01-01T00:00:00Z' }]);
    const r = await upsertStickyComment(c, 7, BODY);
    expect(r).toMatchObject({ posted: true, action: 'unchanged' });
    expect(c.calls.some((x) => x.startsWith('update') || x === 'create')).toBe(false);
  });

  it('never matches a comment that only mentions the marker later in the text', async () => {
    const c = new MockClient([{ id: 3, body: `quoted: ${COMMENT_MARKER}`, createdAt: '2026-01-01T00:00:00Z' }]);
    const r = await upsertStickyComment(c, 7, BODY);
    expect(r).toMatchObject({ action: 'created' });
  });
});

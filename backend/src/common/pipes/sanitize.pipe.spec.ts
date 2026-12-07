// sanitize-html's own dependency chain ships ESM that ts-jest's default
// (non-babel) transform can't load, even though it resolves fine under
// plain Node/webpack at runtime (verified manually: `require('sanitize-html')`
// works in this project as built). Mocked here so this spec exercises the
// pipe's own logic — the exemption list and recursive walk — without
// fighting Jest's module resolution for a trusted third-party lib.
jest.mock('sanitize-html', () => ({
  __esModule: true,
  // Approximates real sanitize-html with allowedTags:[] — script/style
  // content is dropped entirely (verified against the real library),
  // every other tag is stripped but its inner text is kept.
  default: (input: string) =>
    input.replace(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, '').replace(/<[^>]*>/g, ''),
}));

import { SanitizePipe } from './sanitize.pipe';

describe('SanitizePipe', () => {
  const pipe = new SanitizePipe();
  const meta = { type: 'body' } as any;

  it('strips script tags from a plain string field', () => {
    const out = pipe.transform({ name: '<script>alert(1)</script>Jane' }, meta) as any;
    expect(out.name).toBe('Jane');
  });

  it('strips markup nested in arrays and objects', () => {
    const out = pipe.transform(
      { items: [{ note: '<img src=x onerror=alert(1)>hi' }] },
      meta,
    ) as any;
    expect(out.items[0].note).toBe('hi');
  });

  it('leaves credential-shaped fields untouched, even with special characters', () => {
    const tricky = 'P@ss<w&ord>123';
    const out = pipe.transform({ password: tricky, token: tricky }, meta) as any;
    expect(out.password).toBe(tricky);
    expect(out.token).toBe(tricky);
  });

  it('passes through non-string values unchanged', () => {
    const out = pipe.transform({ age: 30, active: true, when: null }, meta) as any;
    expect(out).toEqual({ age: 30, active: true, when: null });
  });

  it('does not touch custom-decorator params (@CurrentUser, @UploadedFile, etc.)', () => {
    const customMeta = { type: 'custom' } as any;
    const user = { userId: '1', roles: ['HR'] };
    expect(pipe.transform(user, customMeta)).toBe(user);
  });

  it('never shreds a Buffer, even if it somehow reaches a body/query/param slot', () => {
    const buf = Buffer.from('hello');
    const out = pipe.transform(buf, meta);
    expect(Buffer.isBuffer(out)).toBe(true);
    expect((out as Buffer).toString()).toBe('hello');
  });
});

/**
 * allow-list-scope.test.ts – A receiver bundle only carries the organizations,
 * endpoints and roles of the networks (parents) of the receiving endpoint;
 * everything else is deleted, statelessly, in every bundle.
 * Pure test: no database.
 * Dependencies: lib/allowListBundle, lib/allowListInput
 */
import {
  buildAllowListBundle,
  affiliationUrl,
  endpointUrl,
  organizationUrl,
  type AllowListEntry,
  type AllowListMember,
} from '../lib/allowListBundle';
import { fullViewInput, receiverViewInput, type StoredAllowListInput } from '../lib/allowListInput';

const MII = 'mii.example.de';
const NUM = 'num.example.de';
const thumb = 'a'.repeat(128);

function member(
  identifier: string,
  affs: Array<{ parent: string; endpoint: string; roles?: string[] }>,
  extra: Partial<AllowListMember> = {},
): AllowListMember {
  const endpoints = Array.from(new Set(affs.map((a) => a.endpoint)));
  return {
    identifier,
    name: identifier,
    thumbprints: [thumb],
    endpoints: endpoints.map((e) => ({ identifier: e, name: null, address: `https://${e}/fhir` })),
    affiliations: affs.map((a) => ({ ...a, roles: a.roles ?? ['DIC'] })),
    removedAffiliations: [],
    ...extra,
  };
}

const receiver = member('r.example.de', [{ parent: MII, endpoint: 'r-mii' }]);
const a = member('a.example.de', [{ parent: MII, endpoint: 'a-mii' }]);
const b = member('b.example.de', [{ parent: NUM, endpoint: 'b-num' }]);
const c = member('c.example.de', [
  { parent: MII, endpoint: 'c-mii' },
  { parent: NUM, endpoint: 'c-num' },
]);

const stored: StoredAllowListInput = {
  members: [receiver, a, b, c],
  removed: [],
  parentNames: { [MII]: 'MII', [NUM]: 'NUM' },
};

function entries(s: StoredAllowListInput, org: string, endpoint: string): AllowListEntry[] {
  return buildAllowListBundle(receiverViewInput(s, org, endpoint)).entry ?? [];
}
const puts = (e: AllowListEntry[]) =>
  e.filter((x) => x.request.method === 'PUT').map((x) => x.request.url);
const dels = (e: AllowListEntry[]) =>
  e.filter((x) => x.request.method === 'DELETE').map((x) => x.request.url);

describe('receiver bundle scoped to the endpoint parents', () => {
  const e = entries(stored, 'r.example.de', 'r-mii');

  it('publishes a member of the same network', () => {
    expect(puts(e)).toEqual(
      expect.arrayContaining([
        organizationUrl('a.example.de'),
        endpointUrl('a-mii'),
        affiliationUrl(MII, 'a.example.de', 'a-mii'),
      ]),
    );
  });

  it('deletes a member of another network and publishes nothing of it', () => {
    expect(dels(e)).toEqual(
      expect.arrayContaining([
        organizationUrl('b.example.de'),
        endpointUrl('b-num'),
        affiliationUrl(NUM, 'b.example.de', 'b-num'),
      ]),
    );
    expect(puts(e).filter((u) => u.includes('b.example.de') || u.includes('b-num'))).toEqual([]);
  });

  it('reduces a member of both networks to the shared one and deletes the rest', () => {
    expect(puts(e)).toEqual(
      expect.arrayContaining([
        organizationUrl('c.example.de'),
        endpointUrl('c-mii'),
        affiliationUrl(MII, 'c.example.de', 'c-mii'),
      ]),
    );
    expect(puts(e)).not.toContain(endpointUrl('c-num'));
    expect(puts(e)).not.toContain(affiliationUrl(NUM, 'c.example.de', 'c-num'));
    expect(dels(e)).toEqual(
      expect.arrayContaining([endpointUrl('c-num'), affiliationUrl(NUM, 'c.example.de', 'c-num')]),
    );
    expect(dels(e)).not.toContain(organizationUrl('c.example.de'));
  });

  it('publishes its own parent and deletes the other one', () => {
    expect(puts(e)).toContain(organizationUrl(MII));
    expect(puts(e)).not.toContain(organizationUrl(NUM));
    expect(dels(e)).toContain(organizationUrl(NUM));
    expect(dels(e)).not.toContain(organizationUrl(MII));
  });

  it('has no DELETE for anything it publishes and no dangling references', () => {
    const published = new Set(puts(e));
    expect(dels(e).filter((u) => published.has(u))).toEqual([]);
    const fullUrls = new Set(e.map((x) => x.fullUrl).filter(Boolean));
    const refs: string[] = [];
    for (const x of e) {
      const r = x.resource as Record<string, unknown> | undefined;
      if (r?.resourceType === 'OrganizationAffiliation') {
        const o = r.organization as { reference: string };
        const m = r.participatingOrganization as { reference: string };
        const ep = (r.endpoint as Array<{ reference: string }>)[0];
        refs.push(m.reference, ep.reference);
        if (o.reference.startsWith('urn:')) refs.push(o.reference);
      }
      if (r?.resourceType === 'Organization') {
        refs.push(
          ...((r.endpoint ?? []) as Array<{ reference: string }>).map((x2) => x2.reference),
        );
      }
    }
    refs.filter((r) => r.startsWith('urn:')).forEach((r) => expect(fullUrls.has(r)).toBe(true));
  });

  it('keeps an existing removedAffiliations/removedEndpoints of a shared member', () => {
    const m = member('d.example.de', [{ parent: MII, endpoint: 'd-mii' }], {
      removedAffiliations: [{ parent: MII, endpoint: 'd-old' }],
      removedEndpoints: ['d-old'],
    });
    const out = entries({ ...stored, members: [receiver, m] }, 'r.example.de', 'r-mii');
    expect(dels(out)).toEqual(
      expect.arrayContaining([endpointUrl('d-old'), affiliationUrl(MII, 'd.example.de', 'd-old')]),
    );
  });

  it('leaves withdrawn organizations deleted as before', () => {
    const out = entries(
      {
        ...stored,
        removed: [{ identifier: 'gone.example.de', endpoints: ['g-ep'], affiliations: [] }],
      },
      'r.example.de',
      'r-mii',
    );
    expect(dels(out)).toEqual(
      expect.arrayContaining([organizationUrl('gone.example.de'), endpointUrl('g-ep')]),
    );
  });
});

describe('receiver with endpoints in two networks', () => {
  const two = member('r.example.de', [
    { parent: MII, endpoint: 'r-mii' },
    { parent: NUM, endpoint: 'r-num' },
  ]);
  const s: StoredAllowListInput = { ...stored, members: [two, a, b, c] };

  it('the MII endpoint sees MII members and deletes NUM-only ones', () => {
    const e = entries(s, 'r.example.de', 'r-mii');
    expect(puts(e)).toContain(organizationUrl('a.example.de'));
    expect(puts(e)).not.toContain(organizationUrl('b.example.de'));
    expect(dels(e)).toContain(organizationUrl('b.example.de'));
  });

  it('the NUM endpoint sees NUM members and deletes MII-only ones', () => {
    const e = entries(s, 'r.example.de', 'r-num');
    expect(puts(e)).toContain(organizationUrl('b.example.de'));
    expect(puts(e)).toContain(endpointUrl('c-num'));
    expect(puts(e)).not.toContain(endpointUrl('c-mii'));
    expect(puts(e)).not.toContain(organizationUrl('a.example.de'));
    expect(dels(e)).toContain(organizationUrl('a.example.de'));
    expect(dels(e)).toContain(endpointUrl('c-mii'));
  });
});

describe('receiver endpoint without a membership', () => {
  it('publishes no member and deletes everything else', () => {
    const e = entries(stored, 'r.example.de', 'r-unknown');
    expect(puts(e)).toEqual([]);
    expect(dels(e)).toEqual(
      expect.arrayContaining([
        organizationUrl('a.example.de'),
        organizationUrl('b.example.de'),
        organizationUrl('c.example.de'),
        organizationUrl(MII),
        organizationUrl(NUM),
      ]),
    );
  });
});

describe('out-of-scope parent that is also a member', () => {
  it('is not deleted while it is a visible member', () => {
    const parentMember = member(NUM, [{ parent: MII, endpoint: 'num-ep' }]);
    const x = member('x.example.de', [{ parent: NUM, endpoint: 'x-num' }]);
    const s: StoredAllowListInput = { ...stored, members: [receiver, parentMember, x] };
    const e = entries(s, 'r.example.de', 'r-mii');
    expect(puts(e)).toContain(organizationUrl(NUM));
    expect(dels(e)).not.toContain(organizationUrl(NUM));
    expect(dels(e)).toContain(organizationUrl('x.example.de'));
  });
});

describe('network-wide bundle', () => {
  it('still contains every member and every parent', () => {
    const e = buildAllowListBundle(fullViewInput(stored)).entry ?? [];
    expect(puts(e)).toEqual(
      expect.arrayContaining([
        organizationUrl('b.example.de'),
        endpointUrl('c-num'),
        organizationUrl(NUM),
      ]),
    );
    expect(dels(e)).toEqual([]);
  });
});

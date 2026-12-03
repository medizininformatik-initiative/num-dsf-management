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

/** No DELETE of anything PUT, no dangling urn:uuid reference, no PUT-referenced conditional URL deleted. */
function expectConsistent(e: AllowListEntry[]): void {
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
      refs.push(o.reference, m.reference, ep.reference);
    }
    if (r?.resourceType === 'Organization') {
      refs.push(...((r.endpoint ?? []) as Array<{ reference: string }>).map((x2) => x2.reference));
    }
    if (r?.resourceType === 'Endpoint') {
      refs.push((r.managingOrganization as { reference: string }).reference);
    }
  }
  const deleted = new Set(dels(e));
  for (const ref of refs) {
    if (ref.startsWith('urn:')) expect(fullUrls.has(ref)).toBe(true);
    else expect(deleted.has(ref)).toBe(false);
  }
}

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
    expectConsistent(e);
  });

  it('deletes every parent after every affiliation', () => {
    const urls = e.filter((x) => x.request.method === 'DELETE').map((x) => x.request.url);
    const lastAff = Math.max(
      ...urls.map((u, i) => (u.startsWith('OrganizationAffiliation') ? i : -1)),
    );
    const firstParent = urls.indexOf(organizationUrl(NUM));
    expect(lastAff).toBeGreaterThanOrEqual(0);
    expect(firstParent).toBeGreaterThan(lastAff);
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
  it('publishes nothing and deletes nothing of the site (only withdrawn organizations)', () => {
    const s: StoredAllowListInput = {
      ...stored,
      removed: [{ identifier: 'gone.example.de', endpoints: [], affiliations: [] }],
    };
    const e = entries(s, 'r.example.de', 'r-unknown');
    expect(puts(e)).toEqual([]);
    expect(dels(e)).toEqual([organizationUrl('gone.example.de')]);
  });

  it('does the same for a receiver that is not approved', () => {
    const e = entries(stored, 'new.example.de', 'new-ep');
    expect(puts(e)).toEqual([]);
    expect(dels(e)).toEqual([]);
  });

  it('does the same for a receiver suspended by an incident (withdrawn)', () => {
    const s: StoredAllowListInput = {
      ...stored,
      members: [a, b, c],
      removed: [
        {
          identifier: 'r.example.de',
          endpoints: ['r-mii'],
          affiliations: [{ parent: MII, endpoint: 'r-mii' }],
        },
      ],
    };
    const e = entries(s, 'r.example.de', 'r-mii');
    expect(puts(e)).toEqual([]);
    expect(dels(e).filter((u) => !u.includes('r.example.de') && !u.includes('r-mii'))).toEqual([]);
  });
});

describe('receiver that is itself a parent', () => {
  it('keeps the members whose parent is the receiver', () => {
    const child = member('kid.example.de', [{ parent: 'r.example.de', endpoint: 'kid-ep' }]);
    const s: StoredAllowListInput = { ...stored, members: [receiver, child, b] };
    const e = entries(s, 'r.example.de', 'r-mii');
    expect(puts(e)).toContain(organizationUrl('kid.example.de'));
    expect(dels(e)).not.toContain(organizationUrl('kid.example.de'));
    expect(dels(e)).toContain(organizationUrl('b.example.de'));
    expectConsistent(e);
  });
});

describe('reduced member that is no longer publishable', () => {
  it('is removed completely instead of silently dropped', () => {
    const noThumb = member(
      'nt.example.de',
      [
        { parent: MII, endpoint: 'nt-mii' },
        { parent: NUM, endpoint: 'nt-num' },
      ],
      { thumbprints: [] },
    );
    const s: StoredAllowListInput = { ...stored, members: [receiver, noThumb] };
    const e = entries(s, 'r.example.de', 'r-mii');
    expect(dels(e)).toEqual(
      expect.arrayContaining([organizationUrl('nt.example.de'), endpointUrl('nt-num')]),
    );
    expectConsistent(e);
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

describe('parent in the scope that is also an out-of-scope member', () => {
  it('is published as a parent and not deleted as an organization', () => {
    const asMember = member(MII, [{ parent: NUM, endpoint: 'mii-ep' }]);
    const s: StoredAllowListInput = { ...stored, members: [receiver, a, asMember] };
    const e = entries(s, 'r.example.de', 'r-mii');
    expect(puts(e)).toContain(organizationUrl(MII));
    expect(dels(e)).not.toContain(organizationUrl(MII));
    expect(dels(e)).toContain(endpointUrl('mii-ep'));
    expectConsistent(e);
  });
});

describe('every fixture is consistent', () => {
  it.each([
    ['r-mii', stored],
    ['r-unknown', stored],
  ] as Array<[string, StoredAllowListInput]>)('endpoint %s', (ep, st) => {
    expectConsistent(entries(st, 'r.example.de', ep));
  });
});

describe('endpoints of a shared member', () => {
  it('keeps an endpoint without any affiliation and deletes only outside-only ones', () => {
    const m = member(
      'e.example.de',
      [
        { parent: MII, endpoint: 'e-mii' },
        { parent: NUM, endpoint: 'e-num' },
      ],
      {
        endpoints: [
          { identifier: 'e-mii', name: null, address: 'https://e-mii/fhir' },
          { identifier: 'e-num', name: null, address: 'https://e-num/fhir' },
          { identifier: 'e-bpe', name: null, address: 'https://e-bpe/fhir' },
        ],
      },
    );
    const e = entries({ ...stored, members: [receiver, m] }, 'r.example.de', 'r-mii');
    expect(puts(e)).toEqual(expect.arrayContaining([endpointUrl('e-mii'), endpointUrl('e-bpe')]));
    expect(puts(e)).not.toContain(endpointUrl('e-num'));
    expect(dels(e)).toContain(endpointUrl('e-num'));
    expect(dels(e)).not.toContain(endpointUrl('e-bpe'));
    expectConsistent(e);
  });
});

describe('out-of-scope member removal', () => {
  it('also deletes affiliations and endpoints it removed earlier', () => {
    const left = member('l.example.de', [{ parent: NUM, endpoint: 'l-num' }], {
      removedAffiliations: [{ parent: MII, endpoint: 'l-mii' }],
      removedEndpoints: ['l-old'],
    });
    const e = entries({ ...stored, members: [receiver, left] }, 'r.example.de', 'r-mii');
    expect(puts(e).filter((u) => u.includes('l.example.de') || u.includes('l-'))).toEqual([]);
    expect(dels(e)).toEqual(
      expect.arrayContaining([
        organizationUrl('l.example.de'),
        endpointUrl('l-num'),
        endpointUrl('l-old'),
        affiliationUrl(NUM, 'l.example.de', 'l-num'),
        affiliationUrl(MII, 'l.example.de', 'l-mii'),
      ]),
    );
    expectConsistent(e);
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

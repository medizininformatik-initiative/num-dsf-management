/**
 * notification-secondary.test.ts – deliver() hands the expanded recipient list (primary plus the
 * helper's secondary) to the transport; the verification-code mail goes to the new address only.
 * Mocks nodemailer and lib/secondaryRecipients. NODE_ENV is switched off 'test' for the import
 * so the send functions are not short-circuited.
 * Dependencies: nodemailer (mocked), notification.service, lib/secondaryRecipients (mocked)
 */
const sendMailMock = jest.fn<Promise<unknown>, [Record<string, unknown>]>();
const withSecondaryMock = jest.fn<Promise<string[]>, [string | string[]]>();

jest.mock('nodemailer', () => ({
  __esModule: true,
  default: { createTransport: jest.fn(() => ({ sendMail: sendMailMock })) },
}));
jest.mock('../lib/secondaryRecipients', () => ({
  withSecondaryAddresses: (to: string | string[]) => withSecondaryMock(to),
}));

describe('notification.service – second address', () => {
  const savedEnv = process.env.NODE_ENV;
  let svc: typeof import('../services/notification.service');

  beforeAll(async () => {
    (process.env as Record<string, string | undefined>).NODE_ENV = 'development';
    jest.resetModules();
    svc = await import('../services/notification.service');
  });

  afterAll(() => {
    (process.env as Record<string, string | undefined>).NODE_ENV = savedEnv;
  });

  beforeEach(() => {
    sendMailMock.mockReset().mockResolvedValue({});
    withSecondaryMock.mockReset();
  });

  it('sends admin mails to the expanded list', async () => {
    withSecondaryMock.mockResolvedValue(['a@x.de', 'b@x.de', 'sec@y.de']);
    await svc.sendAdminNewRequestEmail(['a@x.de', 'b@x.de'], 'Org', 'org.de', 'me@x.de');
    expect(withSecondaryMock).toHaveBeenCalledWith(['a@x.de', 'b@x.de']);
    expect(sendMailMock.mock.calls[0][0].to).toBe('a@x.de,b@x.de,sec@y.de');
  });

  it('sends the code mail to the new address only, without expansion', async () => {
    await svc.sendSecondaryEmailCodeEmail('new@y.de', '123456');
    expect(withSecondaryMock).not.toHaveBeenCalled();
    expect(sendMailMock.mock.calls[0][0].to).toBe('new@y.de');
    expect(String(sendMailMock.mock.calls[0][0].text)).toContain('123456');
  });
});

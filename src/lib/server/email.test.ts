import nodemailer from 'nodemailer';
import { describe, expect, it, vi } from 'vitest';
import { isEmailAddress } from '#lib/field-rules.ts';

vi.mock('$app/env/private', () => ({ SMTP_SECURITY: 'starttls' }));
vi.mock('./db/index.ts', () => ({ db: {}, pool: {} }));
const { againAfter, isLoopback, relayOptions } = await import('./email.ts');

describe('the relay', () => {
	it('must upgrade to TLS by STARTTLS unless told otherwise, on 587', () => {
		expect(relayOptions({ host: 'smtp.example.com', security: 'starttls' })).toMatchObject({
			port: 587,
			secure: false,
			requireTLS: true,
			ignoreTLS: false
		});
	});

	it('speaks TLS from the first byte under tls, on 465', () => {
		expect(relayOptions({ host: 'smtp.example.com', security: 'tls' })).toMatchObject({
			port: 465,
			secure: true,
			requireTLS: false
		});
	});

	it('takes the port it is given, as clouds that block 587 need', () => {
		expect(relayOptions({ host: 'smtp.example.com', port: 2587, security: 'starttls' }).port).toBe(
			2587
		);
	});

	it('is never sent to below TLS 1.2, and its certificate is never left unchecked', () => {
		for (const security of ['starttls', 'tls', 'none'] as const) {
			const { tls } = relayOptions({ host: '127.0.0.1', security });
			expect(tls.minVersion).toBe('TLSv1.2');
			expect(tls).not.toHaveProperty('rejectUnauthorized');
		}
	});

	it('is trusted by the authorities a CA file names, in place of the system’s', () => {
		const ca = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';
		expect(relayOptions({ host: '127.0.0.1', security: 'starttls', ca }).tls.ca).toBe(ca);
	});

	it('is signed in to whenever there is someone to sign in as, offered or not', () => {
		expect(
			relayOptions({
				host: 'email-smtp.us-west-2.amazonaws.com',
				security: 'starttls',
				username: 'AKIAEXAMPLE',
				password: 'a/b+c'
			})
		).toMatchObject({ auth: { user: 'AKIAEXAMPLE', pass: 'a/b+c' }, forceAuth: true });
		expect(relayOptions({ host: '127.0.0.1', security: 'none' })).toMatchObject({
			auth: undefined,
			forceAuth: false
		});
	});

	it('takes a username only with a password, and the other way about', () => {
		expect(() =>
			relayOptions({ host: 'smtp.example.com', security: 'tls', username: 'u' })
		).toThrow(/go together/);
		expect(() =>
			relayOptions({ host: 'smtp.example.com', security: 'tls', password: 'p' })
		).toThrow(/go together/);
	});

	it('without TLS, is sent a password only on this machine', () => {
		const signIn = { username: 'u', password: 'p' };
		expect(() => relayOptions({ host: 'relay.lan', security: 'none', ...signIn })).toThrow(
			/in the clear/
		);
		for (const host of ['127.0.0.1', 'localhost', '::1', '[::1]'])
			expect(relayOptions({ host, security: 'none', ...signIn }).ignoreTLS).toBe(true);
	});

	it('greets as it is told to, or as nodemailer would', () => {
		expect(relayOptions({ host: 'h', security: 'tls', heloName: 'kestrel.example' }).name).toBe(
			'kestrel.example'
		);
		expect(relayOptions({ host: 'h', security: 'tls' }).name).toBeUndefined();
	});
});

describe('this machine', () => {
	it('is loopback, by name or address', () => {
		for (const host of ['localhost', 'LOCALHOST', '127.0.0.1', '127.1.2.3', '::1', '[::1]'])
			expect(isLoopback(host), host).toBe(true);
		for (const host of ['192.168.1.10', 'relay.lan', 'localhost.example.com', '::2'])
			expect(isLoopback(host), host).toBe(false);
	});
});

describe('a message the relay put off', () => {
	it('is tried later each time, then hourly', () => {
		expect([1, 2, 3, 4, 5, 20].map(againAfter)).toEqual([60, 300, 900, 3600, 3600, 3600]);
	});
});

describe('an address reckon takes', () => {
	// Every character a name may hold before the @, and every way the rule lets
	// a domain be written.
	const taken = [
		"!#$%&'*+-/=?^_`{|}~@example.com",
		'sam.lee+jobs@example.co.uk',
		'Sam.Lee@Example.COM',
		'1099@2024.example.com',
		'a@0x1.example',
		'sam@xn--80ak6aa92e.xn--p1ai',
		`${'a'.repeat(64)}@${'b'.repeat(63)}.com`
	];

	it('is the one mailbox nodemailer sends to, its domain in any case', async () => {
		const transport = nodemailer.createTransport({ jsonTransport: true });
		for (const to of taken) {
			expect(isEmailAddress(to), to).toBe(true);
			const at = to.lastIndexOf('@');
			const mailbox = to.slice(0, at + 1) + to.slice(at + 1).toLowerCase();
			const { envelope, message } = await transport.sendMail({
				from: 'reckon@example.com',
				to,
				replyTo: to,
				text: 'x'
			});
			expect(envelope.to, to).toEqual([mailbox]);
			const { replyTo } = JSON.parse(String(message)) as { replyTo: unknown };
			expect(replyTo, to).toEqual([{ address: mailbox, name: '' }]);
		}
	});
});

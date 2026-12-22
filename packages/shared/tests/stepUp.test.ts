import assert from 'node:assert/strict';
import { beforeEach, describe, test } from 'node:test';
import { StepUpCancelled, forgetStepUp, stepUp, type StepUpAnswer, type StepUpHeaders, type StepUpPrompt } from '../src/stepUp';

/**
 * The step-up flow the website and app security screens use (A6).
 */
const apiError = (code: string, message = code) => Object.assign(new Error(message), { code });
const reauthRequired = () => apiError('reauth_required', 'For your security, confirm it is you.');

function script(answers: (StepUpAnswer | null)[]) {
  const prompts: StepUpPrompt[] = [];
  return {
    prompts,
    ask: async (prompt: StepUpPrompt) => {
      prompts.push(prompt);
      return answers.shift() ?? null;
    },
  };
}

beforeEach(() => forgetStepUp());

describe('stepUp', () => {
  test('no prompt when the server accepts the request as it is', async () => {
    const ask = script([]);
    const result = await stepUp(async () => 'ok', { ask: ask.ask, confirm: async () => assert.fail('no reauth needed') });
    assert.equal(result, 'ok');
    assert.equal(ask.prompts.length, 0);
  });

  test('on reauth_required it asks for the password, then retries once with X-Reauth', async () => {
    const seen: StepUpHeaders[] = [];
    const ask = script([{ password: 'secret-pw' }]);
    const confirmed: StepUpAnswer[] = [];
    const result = await stepUp(
      async (headers) => {
        seen.push(headers);
        if (!headers) throw reauthRequired();
        return 'done';
      },
      { ask: ask.ask, confirm: async (a) => { confirmed.push(a); return { reauthToken: 'tok-1', expiresAt: new Date(Date.now() + 600_000).toISOString() }; } },
    );
    assert.equal(result, 'done');
    assert.deepEqual(seen, [undefined, { 'X-Reauth': 'tok-1' }]);
    assert.deepEqual(confirmed, [{ password: 'secret-pw' }]);
    assert.deepEqual(ask.prompts, [{ needsCode: false, problem: null }]);
  });

  test('asks for the authenticator code when the server says two-factor is on', async () => {
    const ask = script([{ password: 'pw' }, { password: 'pw', code: ' 123456 ' }]);
    const confirmed: StepUpAnswer[] = [];
    await stepUp(
      async (headers) => { if (!headers) throw reauthRequired(); return 1; },
      {
        ask: ask.ask,
        confirm: async (a) => {
          confirmed.push(a);
          if (!a.code) throw apiError('two_factor_required');
          return { reauthToken: 'tok', expiresAt: new Date(Date.now() + 600_000).toISOString() };
        },
      },
    );
    assert.deepEqual(ask.prompts.map((p) => p.needsCode), [false, true]);
    assert.deepEqual(confirmed[1], { password: 'pw', code: '123456' });
  });

  test('a wrong password asks again and says why', async () => {
    const ask = script([{ password: 'nope' }, { password: 'right' }]);
    await stepUp(
      async (headers) => { if (!headers) throw reauthRequired(); return 1; },
      { ask: ask.ask, confirm: async (a) => { if (a.password !== 'right') throw apiError('bad_request', 'Your password is not correct.'); return { reauthToken: 't', expiresAt: new Date(Date.now() + 600_000).toISOString() }; } },
    );
    assert.equal(ask.prompts[1]!.problem, 'Your password is not correct.');
  });

  test('cancelling stops without retrying', async () => {
    let calls = 0;
    await assert.rejects(
      stepUp(async () => { calls += 1; throw reauthRequired(); }, { ask: script([null]).ask, confirm: async () => assert.fail('not confirmed') }),
      (error) => error instanceof StepUpCancelled,
    );
    assert.equal(calls, 1);
  });

  test('other errors pass straight through with no prompt', async () => {
    const ask = script([]);
    await assert.rejects(stepUp(async () => { throw apiError('validation_error', 'That code is not right.'); }, { ask: ask.ask, confirm: async () => assert.fail() }), /That code is not right/);
    assert.equal(ask.prompts.length, 0);
  });

  test('too many tries is final', async () => {
    await assert.rejects(
      stepUp(async () => { throw reauthRequired(); }, { ask: script([{ password: 'x' }, { password: 'y' }]).ask, confirm: async () => { throw apiError('rate_limited', 'Too many attempts.'); } }),
      /Too many attempts/,
    );
  });

  test('the step-up token is reused until it expires, so setup then enable asks once', async () => {
    let clock = 1_000_000;
    const ask = script([{ password: 'pw' }, { password: 'pw' }]);
    const deps = { ask: ask.ask, now: () => clock, confirm: async () => ({ reauthToken: `tok-${ask.prompts.length}`, expiresAt: new Date(clock + 600_000).toISOString() }) };
    const run = async (headers: StepUpHeaders) => { if (!headers) throw reauthRequired(); return headers['X-Reauth']; };
    assert.equal(await stepUp(run, deps), 'tok-1');
    assert.equal(await stepUp(run, deps), 'tok-1', 'second call uses the held token');
    assert.equal(ask.prompts.length, 1);
    clock += 10 * 60_000; // expired
    assert.equal(await stepUp(run, deps), 'tok-2');
    assert.equal(ask.prompts.length, 2);
  });

  test('a held token the server no longer accepts is dropped and the person is asked again', async () => {
    const ask = script([{ password: 'a' }, { password: 'b' }]);
    let n = 0;
    const deps = { ask: ask.ask, confirm: async () => ({ reauthToken: `t${++n}`, expiresAt: new Date(Date.now() + 600_000).toISOString() }) };
    let reject = 't1';
    const run = async (headers: StepUpHeaders) => { if (!headers || headers['X-Reauth'] === reject) throw reauthRequired(); return headers['X-Reauth']; };
    reject = '';
    assert.equal(await stepUp(run, deps), 't1');
    reject = 't1'; // e.g. this device signed in again
    assert.equal(await stepUp(run, deps), 't2');
  });
});

import { expect } from 'chai';
import { detectFamily, type ProbeReader } from './detect';
import { fail, ok } from './modbus/result';

/**
 * A fake device: the answered addresses with their first word; everything else is refused with exception 2.
 *
 * @param answers answered `fc:address` keys and their value
 * @param broken `fc:address` keys that time out
 * @param busy `fc:address` keys answered with exception 6 (device busy)
 */
const device =
    (answers: Record<string, number | number[]>, broken: string[] = [], busy: string[] = []): ProbeReader =>
    (fc, address, count) => {
        const key = `${fc}:${address}`;
        if (broken.includes(key)) {
            return Promise.resolve(fail('timeout', 'No response'));
        }
        if (busy.includes(key)) {
            return Promise.resolve({
                ok: false,
                error: { kind: 'exception', message: 'Modbus exception 6', exceptionCode: 6 },
            });
        }
        const answer = answers[key];
        return Promise.resolve(
            key in answers
                ? Array.isArray(answer)
                    ? ok([...answer])
                    : ok(Array.from({ length: count }, (_, i) => (i === 0 ? answer : 0)))
                : { ok: false, error: { kind: 'exception', message: 'Modbus exception 2', exceptionCode: 2 } },
        );
    };

describe('detectFamily', () => {
    it('recognises a Navigator 2.0: system mode at 1005, nothing of the Navigator 10 registers (as the test device)', async () => {
        const detection = await detectFamily(device({ '3:1005': 1 }));
        expect(detection).to.deep.include({ family: 'nav20', confidence: 'high' });
        expect(detection.evidence.join(' ')).to.not.match(/\d+\.\d+\.\d+\.\d+/);
    });

    it('recognises a Navigator 10 by its PV target value or smart grid register, and with less confidence by the heat sink register', async () => {
        expect(await detectFamily(device({ '3:1005': 1, '4:90': 2 }))).to.deep.include({
            family: 'nav10',
            confidence: 'high',
        });
        expect(await detectFamily(device({ '3:1005': 1, '3:88': 0 }))).to.deep.include({
            family: 'nav10',
            confidence: 'high',
        });
        expect(await detectFamily(device({ '3:1005': 1, '4:1068': 0 }))).to.deep.include({
            family: 'nav10',
            confidence: 'medium',
        });
        // the Navigator 2.0 test device answers 4001 (with 0xFFFF), so that register decides nothing
        expect(await detectFamily(device({ '3:1005': 1, '4:4001': 0xffff }))).to.deep.include({
            family: 'nav20',
            confidence: 'high',
        });
    });

    it('does not take a "no value" answer for a Navigator 10 (some Navigator 2.0 controllers answer instead of refusing)', async () => {
        // FLOAT -1.0 in both word orders, UCHAR 0xFF and 0xFFFF
        for (const answers of <Record<string, number[]>[]>[
            { '4:1068': [0, 0xbf80] },
            { '4:1068': [0xbf80, 0] },
            { '3:88': [0xffff, 0xffff] },
            { '4:90': [0x00ff] },
            { '4:90': [0xffff] },
        ]) {
            const detection = await detectFamily(device({ '3:1005': 1, ...answers }));
            expect(detection).to.deep.include({ family: 'nav20', confidence: 'medium' });
            expect(detection.evidence.join(' ')).to.contain('(no value)');
        }
        // one real value among them still decides
        expect(await detectFamily(device({ '3:1005': 1, '4:1068': [0, 0xbf80], '4:90': [2] }))).to.deep.include({
            family: 'nav10',
            confidence: 'high',
        });
        // a smart grid status outside 0-4 is no state either
        expect(await detectFamily(device({ '3:1005': 1, '4:90': [9] }))).to.deep.include({ family: 'nav20' });
    });

    it('decides nothing on a busy or gateway answer to a probe', async () => {
        for (const key of ['4:90', '3:88', '4:1068']) {
            const detection = await detectFamily(device({ '3:1005': 1 }, [], [key]));
            expect(detection).to.deep.include({ family: null, confidence: 'low' });
        }
    });

    it('recognises a Navigator 1.x: 1005 refused, system mode at 2000 (also doubled into both bytes), error number at 1500', async () => {
        expect(await detectFamily(device({ '3:2000': 1, '4:1500': 0 }))).to.deep.include({
            family: 'nav17',
            confidence: 'high',
        });
        expect(await detectFamily(device({ '3:2000': 0x0101, '4:1500': 0 }))).to.deep.include({
            family: 'nav17',
            confidence: 'high',
        });
        expect(await detectFamily(device({ '3:2000': 2 }))).to.deep.include({ family: 'nav17', confidence: 'medium' });
    });

    it('does not decide when nothing matches or a probe fails for other reasons than a refusal', async () => {
        expect(await detectFamily(device({}))).to.deep.include({ family: null });
        expect(await detectFamily(device({ '3:1005': 1 }, ['4:90']))).to.deep.include({
            family: null,
            confidence: 'low',
        });
        expect(await detectFamily(device({}, ['3:1005']))).to.deep.include({ family: null, confidence: 'low' });
        expect(await detectFamily(device({ '3:1005': 99 }))).to.deep.include({ family: null });
    });
});

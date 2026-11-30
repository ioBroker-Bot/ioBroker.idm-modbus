import { expect } from 'chai';
import { loadRegisters } from './registers/plant';
import type { RegisterEntry } from './registers/types';
import { interpretWords, shouldWrite } from './value';

const nav20 = loadRegisters('nav20') as RegisterEntry[];
const reg = (id: string): RegisterEntry => nav20.find(r => r.id === id) as RegisterEntry;

describe('interpretWords', () => {
    it('decodes valid values', () => {
        expect(interpretWords(reg('outdoor_temp'), [0x0000, 0x41ac], 'lowFirst')).to.deep.equal({
            value: 21.5,
            valid: true,
        });
        expect(interpretWords(reg('system_mode'), [1], 'lowFirst')).to.deep.equal({ value: 1, valid: true });
    });
    it('marks the Navigator "not available" markers invalid (measured at the device)', () => {
        // INT16 sentinel -1 (pumps), 0xFFFF in unsigned status registers, -1.0 for missing FLOAT sensors
        expect(interpretWords(reg('charging_pump_status'), [0xffff], 'lowFirst').valid).to.equal(false);
        expect(interpretWords(reg('compressor_status_2'), [0xffff], 'lowFirst').valid).to.equal(false);
        expect(interpretWords(reg('variable_input'), [0xffff], 'lowFirst').valid).to.equal(false);
        expect(interpretWords(reg('hc_a_room_temp'), [0x0000, 0xbf80], 'lowFirst')).to.deep.equal({
            value: null,
            valid: false,
            reason: 'unavailable',
        });
        expect(interpretWords(reg('humidity_sensor'), [0x0000, 0xbf80], 'lowFirst').valid).to.equal(false);
    });
    it('rejects values outside the documented range', () => {
        expect(interpretWords(reg('hp_sum_alarm'), [9], 'lowFirst').valid).to.equal(false);
        expect(interpretWords(reg('dhw_setpoint'), [20], 'lowFirst').valid).to.equal(false); // documented 35..95
    });
    it('says why a reading is invalid and keeps the number of an out-of-range one', () => {
        expect(interpretWords(reg('dhw_setpoint'), [20], 'lowFirst')).to.deep.include({
            valid: false,
            reason: 'below_min',
            raw: 20,
        });
        expect(interpretWords(reg('dhw_charge_off_temp'), [70], 'lowFirst')).to.deep.include({
            valid: false,
            reason: 'above_max',
            raw: 70,
        });
        expect(interpretWords(reg('charging_pump_status'), [0xffff], 'lowFirst')).to.deep.include({
            valid: false,
            reason: 'unavailable',
        });
        expect(interpretWords(reg('outdoor_temp'), [1], 'lowFirst')).to.deep.include({
            valid: false,
            reason: 'undecodable',
        });
    });
    it('treats the all-ones word outside the range as "not available", not as an out-of-range value', () => {
        // valve of an unused heat source: INT16, documented 0..1, answers -1 (the scan of the test device says unavailable)
        expect(interpretWords(reg('valve_heat_source_heat_cool'), [0xffff], 'lowFirst')).to.deep.equal({
            value: null,
            valid: false,
            reason: 'unavailable',
        });
        // a real out-of-range number is still reported as such
        expect(interpretWords(reg('valve_heat_source_heat_cool'), [5], 'lowFirst')).to.deep.include({
            reason: 'above_max',
            raw: 5,
        });
        // an unset external room temperature (FLOAT -1.0, documented 15..30) is "not available" too
        expect(interpretWords(reg('hc_a_ext_room_temp'), [0x0000, 0xbf80], 'lowFirst')).to.deep.equal({
            value: null,
            valid: false,
            reason: 'unavailable',
        });
        expect(interpretWords(reg('hc_a_ext_room_temp'), [0x0000, 0x4348], 'lowFirst')).to.deep.include({
            reason: 'above_max',
            raw: 200,
        });
        // -1 inside a range that contains it is a value (bivalence point -1 °C)
        expect(interpretWords(reg('bivalence_point_1_3rd_gen'), [0xffff], 'lowFirst')).to.deep.include({
            valid: true,
            value: -1,
        });
    });
    it('treats 65534 of the external pump demands as "not set" (all devices answer it, the Navigator 2.0 document is silent)', () => {
        for (const id of ['ext_pump_demand_1', 'ext_pump_demand_2']) {
            expect(interpretWords(reg(id), [65534], 'lowFirst'), id).to.deep.equal({
                value: null,
                valid: false,
                reason: 'unavailable',
            });
        }
        expect(interpretWords(reg('ext_pump_demand_1'), [40], 'lowFirst'), 'a demand of 40 %').to.deep.include({
            valid: true,
            value: 40,
        });
    });
    it('accepts a switch-off temperature up to 67 (the controller stores more than the manual documents)', () => {
        expect(interpretWords(reg('dhw_charge_off_temp'), [63], 'lowFirst')).to.deep.include({
            valid: true,
            value: 63,
        });
        expect(interpretWords(reg('dhw_charge_off_temp'), [67], 'lowFirst').valid).to.equal(true);
    });
    it('treats an undecodable word count as invalid', () => {
        expect(interpretWords(reg('outdoor_temp'), [1], 'lowFirst').valid).to.equal(false);
    });
});

describe('Navigator 10 "not available" words', () => {
    // read-only capture at a Navigator 10 controller, published by Xerolux (idm-heatpump-api, docs/Register-Map-Invariants.md);
    // the same raw words must never become values here
    const nav10 = loadRegisters('nav10') as RegisterEntry[];
    const captured: [number, number[]][] = [
        [1006, [0xffff]], // variable input
        [1650, [0x0000, 0xbf80]], // heating circuit A external room temperature (-1.0)
        [1692, [0x0000, 0xbf80]], // external humidity (-1.0)
        [1714, [0xfffe]], // external groundwater pump demand
        [1715, [0xfffe]],
        [86, [0xffff]], // battery state of charge
        [4001, [0xffff]], // booster fault
        [1392, [0x0000, 0xbf80]], // humidity sensor (-1.0)
        [1147, [0xffff]], // cascade available for heating
    ];
    it('are all invalid', () => {
        for (const [address, words] of captured) {
            const entry = nav10.find(r => r.address === address) as RegisterEntry;
            const decoded = interpretWords(entry, words, 'lowFirst');
            expect(decoded.valid, `${address} ${entry.id}`).to.equal(false);
            // "not available", not an out-of-range value that would be logged as a warning
            expect(decoded.reason, `${address} ${entry.id}`).to.equal('unavailable');
        }
    });
});

describe('shouldWrite', () => {
    const float = { type: 'FLOAT' } as const;
    const uchar = { type: 'UCHAR' } as const;
    it('writes the first value and every change', () => {
        expect(shouldWrite(uchar, undefined, 1, 0)).to.equal(true);
        expect(shouldWrite(uchar, 1, 1, 0)).to.equal(false);
        expect(shouldWrite(uchar, 1, 2, 0)).to.equal(true);
        expect(shouldWrite(uchar, 1, null, 0)).to.equal(true);
        expect(shouldWrite(uchar, null, null, 0)).to.equal(false);
    });
    it('applies a 0.01 deadband to FLOAT values', () => {
        expect(shouldWrite(float, 21.5, 21.505, 0)).to.equal(false);
        expect(shouldWrite(float, 21.5, 21.52, 0)).to.equal(true);
    });
    it('refreshes after 10 unchanged cycles', () => {
        expect(shouldWrite(uchar, 1, 1, 9)).to.equal(false);
        expect(shouldWrite(uchar, 1, 1, 10)).to.equal(true);
    });
});

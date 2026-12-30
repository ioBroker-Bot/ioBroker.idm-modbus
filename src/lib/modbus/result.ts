/** Failure classes of the Modbus layer; callers decide on reconnect/absent-marking from `kind`. */
export type ModbusErrorKind =
    /** TCP connect failed or timed out */
    | 'connect'
    /** no open connection (never connected, or dropped) */
    | 'offline'
    /** no response within the request timeout; the connection has been closed */
    | 'timeout'
    /** the device answered with a Modbus exception (e.g. 02 = illegal data address) */
    | 'exception'
    /** the device refused the login (wrong PIN); asking again can lock the login of the device */
    | 'auth'
    /** malformed or unexpected response; the connection has been closed */
    | 'protocol'
    /** rejected locally before anything was sent */
    | 'invalid';

/** A sanitized error: never contains host names, IP addresses or credentials (CLAUDE.md rule 3 and 16). */
export interface ModbusError {
    kind: ModbusErrorKind;
    message: string;
    /** Modbus exception code when `kind === 'exception'` */
    exceptionCode?: number;
}

/** The failure variant of {@link Result}; assignable to any `Result<T>`. */
export interface Failure {
    ok: false;
    error: ModbusError;
}

/** Result of anything that talks to the outside; the Modbus layer never throws past its boundary. */
export type Result<T> = { ok: true; value: T } | Failure;

/**
 * Build a success result.
 *
 * @param value the payload
 */
export function ok<T>(value: T): Result<T> {
    return { ok: true, value };
}

/**
 * Build a failure result.
 *
 * @param kind failure class
 * @param message sanitized message
 * @param exceptionCode Modbus exception code, if any
 */
export function fail(kind: ModbusErrorKind, message: string, exceptionCode?: number): Failure {
    return { ok: false, error: exceptionCode === undefined ? { kind, message } : { kind, message, exceptionCode } };
}

/** The failure for a call while no connection is open. */
export function notConnected(): Failure {
    return fail('offline', 'Not connected');
}

/** Modbus exception codes that concern the whole device or its gateway, not one register: acknowledge, busy, gateway path/target. */
const DEVICE_WIDE_EXCEPTION_CODES: ReadonlySet<number> = new Set([5, 6, 10, 11]);

/**
 * True for a Modbus exception that says nothing about the requested register (the device is busy or a gateway failed).
 * Such an answer must neither count towards "this register does not exist" nor decide a generation detection.
 *
 * @param error the failure of a read
 */
export function concernsWholeDevice(error: ModbusError): boolean {
    return (
        error.kind === 'exception' &&
        error.exceptionCode !== undefined &&
        DEVICE_WIDE_EXCEPTION_CODES.has(error.exceptionCode)
    );
}

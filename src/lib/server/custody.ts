// Custody: bookings, availability, scan out, scan in. Every write that adds demand or moves gear runs as one
// synchronous transaction under BEGIN IMMEDIATE (opencinecheck.com/docs/developers/database), and the database itself refuses an item out
// twice (assignments_one_open). Plugin hooks (src/lib/plugin-api.md) are called from here and only here.

export {
	Refusal, modelStock, lotsOf, lotHolds, bucketOfItem, capsOf, stockDemands, capacityOf, demandsFor, overdueHolders, availableFor,
	freeBetween, holdersBetween, openSets, closerThan, freeFromNow, type Target, type RuleRefusal, type ModelStock, type Lot,
	type FreeOptions, type Holder, type LineInput
} from './free-now.ts';
export {
	refusalKey, WENT, MAX_BOOKING_DAYS, bookingTimesProblem, NOTE_MAX, setNote, createBooking, refusalsFor, gapBroken, EMPTY_DROP_MIN,
	dropEmptyCheckouts, emptyCheckoutOf, changeReturn, pickupNow, movePickup, setLine, backOnLine, cancelBooking, reopenBooking, closeRest,
	heldScans, openOnBooking, droppedOff, closeEmptyDue, neverOutOnBooking, holdersOf, type AllowOnce, type BookResult, type HeldScan
} from './booking-changes.ts';
export {
	TO_GO, findByCode, unknown, ID_CARD, scanOut, bulkOutNow, countOut, bulkOutOnLine, setAsideFor, readyOn, getReady, countReady,
	heldWaits, handOverHeld, dropHeld, takeAside, isAsideFor, scanOutAdding, type ScanResult
} from './scan-out.ts';
export { countBack, moveHere, scanIn, notBack, markBackByHand, markAllBackByHand, kitBack, verifyLedger } from './scan-in.ts';
export { freeToHandOver, transferBooking, handOverSome, type GivenOver } from './hand-over.ts';
export { stockLossProblem, removalProblem, outOfServiceProblem, whoHasWhat, type OutRow } from './who-has.ts';


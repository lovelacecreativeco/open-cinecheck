// A booking's status, said once for the database, the rules and the pages.

/** Where a booking is: from put together to brought back. */
export type BookingStatus = 'draft' | 'reserved' | 'out' | 'returned' | 'cancelled';

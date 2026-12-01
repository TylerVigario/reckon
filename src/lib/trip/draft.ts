/**
 * A trip as the trip form holds it while it is being recorded or changed: a
 * new one starts empty, and a saved one starts as it was saved
 * (#routes/trips/[id]/change).
 */
export type Visit = { entityId: string; siteId: string | null; askedThere: boolean };

/** A place on a trip, and who it was for there, before any time is put to it. */
export type StopPlace = {
	key: string;
	siteId: string | null;
	address: string | null;
	visits: Visit[];
};

export type StopDraft = StopPlace & {
	/** When it was reached and left, as a clock reads ("09:05"); empty where not recorded. */
	arrived?: string;
	departed?: string;
};

export type TripDraft = {
	clientUuid: string | null;
	day: string;
	driver: string;
	/** Everyone else in the vehicle. */
	riders: string[];
	vehicleId: string | null;
	serviceId: string | null;
	startAddress: string | null;
	endAddress: string | null;
	stops: StopDraft[];
	/** Miles as recorded, and who a drive was given to by hand, by #lib/trip-legs driveKey. */
	typed: Record<string, string>;
	given: Record<string, string[]>;
	odometerStart: string;
	odometerEnd: string;
	note: string;
	/** When it left and got back, as a clock reads, in `zone`; empty where not recorded. */
	left?: string;
	back?: string;
	zone?: string;
};

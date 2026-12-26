// Every migration, by name.
//
// A migration is frozen once it has run anywhere: a change is a new one after
// it, never an edit to one before. Each takes Kysely<any> and imports nothing
// of the app's, so it does today what it did the day it was written. As
// Kysely's documentation puts it, migrations "need to be 'frozen in time'".
//
// A name begins with the moment it was written, in ISO 8601's basic form
// (20261117T1405Z), because Kysely runs migrations in the order their names
// sort, and refuses one that sorts before a migration already run.
//
// Listed here rather than read from a folder, so the server's bundle and
// bin/reckon's carry them: nothing is looked for on disk at runtime.
import type { Migration } from 'kysely/migration';
import * as theSchemaAsItStands from './20261117T1405Z_the_schema_as_it_stands/index.ts';
import * as agreementsNeverTie from './20261117T2356Z_agreements_never_tie.ts';
import * as placesAndPieces from './20261118T0438Z_places_and_pieces.ts';
import * as aLineKeepsItsPieces from './20261118T0528Z_a_line_keeps_its_pieces.ts';
import * as aSiteKeepsItsPlacements from './20261118T0605Z_a_site_keeps_its_placements.ts';
import * as theBusinessCollectsByState from './20261118T1721Z_the_business_collects_by_state.ts';
import * as anAreaCanBeTyped from './20261118T2030Z_an_area_can_be_typed.ts';
import * as aPersonTypesAreasAndPlacesSites from './20261118T2031Z_a_person_types_areas_and_places_sites.ts';
import * as kindsOfSale from './20261120T0048Z_kinds_of_sale.ts';
import * as aLinesTaxSetByHand from './20261120T2227Z_a_line_s_tax_set_by_hand.ts';
import * as aPieceForOneKind from './20261121T1701Z_a_piece_for_one_kind.ts';
import * as aClientIsExemptInAState from './20261125T0423Z_a_client_is_exempt_in_a_state.ts';
import * as aReturnAndAPayment from './20261127T0216Z_a_return_and_a_payment.ts';
import * as aCapCountsWhatItsServiceChargesBy from './20261128T1950Z_a_cap_counts_what_its_service_charges_by.ts';
import * as mileageIsReckonsOwn from './20261129T2344Z_mileage_is_reckons_own.ts';
import * as driveTimeIsAWord from './20261130T0129Z_drive_time_is_a_word.ts';
import * as aDriveTakesTime from './20261130T0130Z_a_drive_takes_time.ts';
import * as everyoneInTheVehicle from './20261201T0600Z_everyone_in_the_vehicle.ts';
import * as aFreeRadius from './20261201T1500Z_a_free_radius.ts';
import * as aVehicleSOwnMileage from './20261209T0417Z_a_vehicle_s_own_mileage.ts';
import * as aClientAddedByMistakeIsTakenOff from './20261211T2044Z_a_client_added_by_mistake_is_taken_off.ts';
import * as aClientSPaymentIsRecorded from './20261211T2211Z_a_client_s_payment_is_recorded.ts';
import * as aSentInvoiceKeepsWhoItWasToAndFrom from './20261213T0029Z_a_sent_invoice_keeps_who_it_was_to_and_from.ts';
import * as unusedHoursCanCarryOver from './20261214T0600Z_unused_hours_can_carry_over.ts';
import * as aCreditNoteCorrectsASentInvoice from './20261215T1707Z_a_credit_note_corrects_a_sent_invoice.ts';
import * as aRetainerSPeriodIsCharged from './20261215T2300Z_a_retainer_s_period_is_charged.ts';
import * as workReachesADraft from './20261216T0000Z_work_reaches_a_draft.ts';
import * as aPaidTripKeepsItsVehicle from './20261225T2257Z_a_paid_trip_keeps_its_vehicle.ts';

export const MIGRATIONS: Readonly<Record<string, Migration>> = {
	'20261117T1405Z_the_schema_as_it_stands': theSchemaAsItStands,
	'20261117T2356Z_agreements_never_tie': agreementsNeverTie,
	'20261118T0438Z_places_and_pieces': placesAndPieces,
	'20261118T0528Z_a_line_keeps_its_pieces': aLineKeepsItsPieces,
	'20261118T0605Z_a_site_keeps_its_placements': aSiteKeepsItsPlacements,
	'20261118T1721Z_the_business_collects_by_state': theBusinessCollectsByState,
	'20261118T2030Z_an_area_can_be_typed': anAreaCanBeTyped,
	'20261118T2031Z_a_person_types_areas_and_places_sites': aPersonTypesAreasAndPlacesSites,
	'20261120T0048Z_kinds_of_sale': kindsOfSale,
	'20261120T2227Z_a_line_s_tax_set_by_hand': aLinesTaxSetByHand,
	'20261121T1701Z_a_piece_for_one_kind': aPieceForOneKind,
	'20261125T0423Z_a_client_is_exempt_in_a_state': aClientIsExemptInAState,
	'20261127T0216Z_a_return_and_a_payment': aReturnAndAPayment,
	'20261128T1950Z_a_cap_counts_what_its_service_charges_by': aCapCountsWhatItsServiceChargesBy,
	'20261129T2344Z_mileage_is_reckons_own': mileageIsReckonsOwn,
	'20261130T0129Z_drive_time_is_a_word': driveTimeIsAWord,
	'20261130T0130Z_a_drive_takes_time': aDriveTakesTime,
	'20261201T0600Z_everyone_in_the_vehicle': everyoneInTheVehicle,
	'20261201T1500Z_a_free_radius': aFreeRadius,
	'20261209T0417Z_a_vehicle_s_own_mileage': aVehicleSOwnMileage,
	'20261211T2044Z_a_client_added_by_mistake_is_taken_off': aClientAddedByMistakeIsTakenOff,
	'20261211T2211Z_a_client_s_payment_is_recorded': aClientSPaymentIsRecorded,
	'20261213T0029Z_a_sent_invoice_keeps_who_it_was_to_and_from': aSentInvoiceKeepsWhoItWasToAndFrom,
	'20261214T0600Z_unused_hours_can_carry_over': unusedHoursCanCarryOver,
	'20261215T1707Z_a_credit_note_corrects_a_sent_invoice': aCreditNoteCorrectsASentInvoice,
	'20261215T2300Z_a_retainer_s_period_is_charged': aRetainerSPeriodIsCharged,
	'20261216T0000Z_work_reaches_a_draft': workReachesADraft,
	'20261225T2257Z_a_paid_trip_keeps_its_vehicle': aPaidTripKeepsItsVehicle
};

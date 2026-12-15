import { highestUsed, operatorRow } from '#lib/server/operator.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
	// The highest numbers already used, of invoices and of credit notes, read
	// out of whatever format each was issued in, prefix and all.
	const [operator, issued, credited] = await Promise.all([
		operatorRow(),
		highestUsed('invoice'),
		highestUsed('credit_note')
	]);
	return { operator, issued: String(issued), credited: String(credited) };
};

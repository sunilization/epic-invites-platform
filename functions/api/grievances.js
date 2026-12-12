import { InputError, json } from '../lib/catalog.js';
import { checkoutBody } from '../lib/checkout-input.js';
import { isPolicyPreview, loadBusinessPolicy, verifiedPublicEmail } from '../lib/business-policy.js';
import { fileComplaint, findComplaint, grievanceError, grievanceText, limitIntake } from '../lib/grievances.js';

export async function onRequestPost({ request, env }) {
  try {
    const db = env.CATALOG_DB;
    const preview = isPolicyPreview(request);
    const policy = await loadBusinessPolicy(db,!preview);
    if (!policy || !verifiedPublicEmail(policy.settings,env) ||
        (!preview && env.EPIC_GRIEVANCES_ENABLED !== 'enabled')) {
      throw new InputError('Online complaint filing is unavailable. Contact support.',503);
    }
    const input = await checkoutBody(request, 24 * 1024);
    if (input.action === 'track') return json(await findComplaint(db,input.reference,input.trackingCode));
    if (input.action !== 'file') throw new InputError('Unknown complaint action.');
    const complaint = grievanceText(input.complaint,'Complaint');
    const now = Math.floor(Date.now() / 1000);
    await limitIntake(db,request.headers.get('CF-Connecting-IP'),now);
    return json(await fileComplaint(db,complaint,'website',now),201);
  } catch (error) {
    return grievanceError(error,json);
  }
}

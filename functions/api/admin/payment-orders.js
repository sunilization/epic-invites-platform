import { InputError, json } from '../../lib/catalog.js';
import { liveCheckoutConfigured, provider, testCheckoutEnabled } from '../../lib/checkout.js';

const paymentId = /^pay_[A-Za-z0-9]{1,64}$/;
const refundId = /^rfnd_[A-Za-z0-9]{1,64}$/;
const pageSize = 25;

export async function onRequestGet({ request, env }) {
  const params = new URL(request.url).searchParams;
  const mode = params.get('mode');
  const live = mode === 'live';
  try {
    if (live ? !liveCheckoutConfigured(env) : mode !== 'test' || !testCheckoutEnabled(env)) {
      throw new InputError('This payment environment is unavailable.',503);
    }
    const db = live ? env.LIVE_CHECKOUT_DB : env.CATALOG_DB;
    const offset = Number(params.get('offset') ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 100_000) throw new InputError('Invalid page offset.');
    const id = params.get('payment');
    if (id !== null) {
      if (!paymentId.test(id)) throw new InputError('Invalid payment reference.');
      const known = await db.prepare('SELECT amount,provider_payment_id FROM epic_checkout_attempts WHERE provider_payment_id=?').bind(id).first();
      if (!known) throw new InputError('Payment not found.',404);
      const credentials = live ? {
        ...env, RAZORPAY_KEY_ID:env.RAZORPAY_LIVE_KEY_ID, RAZORPAY_KEY_SECRET:env.RAZORPAY_LIVE_KEY_SECRET,
      } : env;
      const data = await provider(credentials,'/payments/'+id+'/refunds?count='+pageSize+'&skip='+offset);
      if (!Array.isArray(data.items) || data.items.some(row => !row || row.payment_id !== id || row.currency !== 'INR' ||
          !refundId.test(row.id || '') || !['pending','processed','failed'].includes(row.status) ||
          !Number.isSafeInteger(row.amount) || row.amount < 1 || row.amount > known.amount)) {
        throw new InputError('Refund information is awaiting provider reconciliation.',503);
      }
      return json({
        rows:data.items.map(({id,status,amount,created_at})=>({id,status,amount,created_at})),
        next:data.items.length===pageSize ? offset+pageSize : null,
      });
    }
    const {results} = await db.prepare(
      'SELECT a.template_id,a.amount,a.currency,a.state,a.provider_order_id,a.provider_payment_id,a.created_at,a.captured_at' +
      (live ? ',COALESCE(f.refunded,0) AS refunded' : ',NULL AS refunded') +
      ' FROM epic_checkout_attempts a' + (live ? ' LEFT JOIN epic_live_payment_finance f ON f.attempt_hash=a.attempt_hash' : '') +
      ' ORDER BY a.created_at DESC,a.attempt_hash DESC LIMIT ? OFFSET ?'
    ).bind(pageSize+1,offset).all();
    return json({ rows:results.slice(0,pageSize), next:results.length>pageSize ? offset+pageSize : null });
  } catch (error) {
    return error instanceof InputError ? json({error:error.message},error.status) :
      json({error:'Payment orders are temporarily unavailable.'},503);
  }
}

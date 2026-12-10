async function hmacSha256Hex(secret, message) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return [...new Uint8Array(signature)].map(b => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function onRequestPost({ request, env }) {
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };

  try {
    if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
      return new Response(JSON.stringify({ verified: false, error: "Payment gateway is not configured." }), { status: 503, headers });
    }

    const body = await request.json();
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = body || {};
    if (![razorpay_order_id, razorpay_payment_id, razorpay_signature].every(v => typeof v === "string" && v.length > 0)) {
      return new Response(JSON.stringify({ verified: false, error: "Missing payment details." }), { status: 400, headers });
    }

    // Verify Razorpay's checkout signature on the server.
    const expected = await hmacSha256Hex(
      env.RAZORPAY_KEY_SECRET,
      `${razorpay_order_id}|${razorpay_payment_id}`
    );
    if (!safeEqual(expected, razorpay_signature)) {
      return new Response(JSON.stringify({ verified: false, error: "Invalid payment signature." }), { status: 400, headers });
    }

    // Independently retrieve the payment from Razorpay. Never trust browser claims alone.
    const auth = btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`);
    const paymentResponse = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(razorpay_payment_id)}`, {
      headers: { "Authorization": `Basic ${auth}` }
    });
    const payment = await paymentResponse.json();
    const catalogOrder = env.CATALOG_DB && await env.CATALOG_DB.prepare(
      "SELECT template_id,amount FROM epic_catalog_checkout WHERE order_id=?"
    ).bind(razorpay_order_id).first();
    if ((catalogOrder?.template_id ?? null) !== (body.templateId ?? null)) {
      return new Response(JSON.stringify({ verified: false, error: "Order does not match the selected template." }), { status: 400, headers });
    }
    const expectedAmount = catalogOrder?.amount ?? Number(env.PRICE_PAISE || "19900");

    if (!paymentResponse.ok ||
        payment.order_id !== razorpay_order_id ||
        payment.amount !== expectedAmount ||
        payment.currency !== "INR" ||
        payment.status !== "captured") {
      return new Response(JSON.stringify({ verified: false, error: "Payment is not captured or does not match the product price." }), { status: 402, headers });
    }

    return new Response(JSON.stringify({ verified: true }), { status: 200, headers });
  } catch {
    return new Response(JSON.stringify({ verified: false, error: "Could not verify payment." }), { status: 500, headers });
  }
}

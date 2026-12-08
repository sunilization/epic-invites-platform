export async function onRequestPost({ request, env }) {
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };

  try {
    if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
      return new Response(JSON.stringify({ error: "Payment gateway is not configured." }), { status: 503, headers });
    }

    // The amount is controlled by the server, never trusted from the browser.
    const amount = Number(env.PRICE_PAISE || "19900");
    if (!Number.isInteger(amount) || amount < 100) {
      return new Response(JSON.stringify({ error: "Invalid server price configuration." }), { status: 500, headers });
    }

    const auth = btoa(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`);
    const orderResponse = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        "Authorization": `Basic ${auth}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        amount,
        currency: "INR",
        receipt: `epic_${crypto.randomUUID().replaceAll("-", "").slice(0, 24)}`,
        notes: { product: "EPIC INVITES invitation download" }
      })
    });

    const order = await orderResponse.json();
    if (!orderResponse.ok) {
      return new Response(JSON.stringify({ error: "Could not create payment order." }), { status: 502, headers });
    }

    return new Response(JSON.stringify({
      key_id: env.RAZORPAY_KEY_ID,
      order_id: order.id,
      amount: order.amount,
      currency: order.currency
    }), { status: 200, headers });
  } catch {
    return new Response(JSON.stringify({ error: "Payment service temporarily unavailable." }), { status: 500, headers });
  }
}

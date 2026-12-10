export async function onRequestPost({ request, env }) {
  const headers = { "Content-Type": "application/json", "Cache-Control": "no-store" };

  try {
    if (!env.RAZORPAY_KEY_ID || !env.RAZORPAY_KEY_SECRET) {
      return new Response(JSON.stringify({ error: "Payment gateway is not configured." }), { status: 503, headers });
    }

    // The amount is controlled by the server, never trusted from the browser.
    let amount = Number(env.PRICE_PAISE || "19900");
    const input = await request.json().catch(() => null);
    if (input?.templateId != null) {
      if (!env.CATALOG_DB || typeof input.templateId !== "string" || !/^[a-z0-9-]{1,64}$/.test(input.templateId)) {
        return new Response(JSON.stringify({ error: "Invalid catalog template." }), { status: 400, headers });
      }
      const row = await env.CATALOG_DB.prepare(
        "SELECT published FROM epic_templates WHERE id=? AND archived=0"
      ).bind(input.templateId).first();
      const item = row?.published && JSON.parse(row.published);
      if (!item || item.free || item.kind !== "classic") {
        return new Response(JSON.stringify({ error: "Template checkout unavailable." }), { status: 409, headers });
      }
      amount = item.discount ?? item.price;
    }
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

    if (input?.templateId != null) {
      if (typeof order.id !== "string" || order.amount !== amount || order.currency !== "INR") {
        return new Response(JSON.stringify({ error: "Unexpected order details." }), { status: 502, headers });
      }
      await env.CATALOG_DB.prepare("INSERT INTO epic_catalog_checkout(order_id,template_id,amount) VALUES (?,?,?)")
        .bind(order.id, input.templateId, amount).run();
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

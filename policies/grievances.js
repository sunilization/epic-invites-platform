const element = id => document.getElementById(id);
const status = element('complaintStatus');
const date = new Intl.DateTimeFormat('en-IN',{dateStyle:'medium',timeStyle:'short',timeZone:'Asia/Kolkata'});
const displayTime = seconds => date.format(seconds * 1000) + ' IST';

async function submit(form, input) {
  const button = form.querySelector('button');
  button.disabled = true;
  status.textContent = 'Submitting…';
  element('complaintReceipt').hidden = true;
  element('receiptText').textContent = '';
  try {
    const response = await fetch('/api/grievances',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)});
    const row = await response.json();
    if (!response.ok) throw new Error(row.error);
    const lines = [
      'Reference: ' + row.id,
      ...(row.trackingCode ? ['Private tracking code: ' + row.trackingCode] : []),
      'Acknowledged: ' + displayTime(row.acknowledged_at),
      'Resolution due: ' + displayTime(row.due_at),
      'Status: ' + (row.resolved_at ? 'Resolved' : row.recorded_at ? 'In review' : 'Acknowledged'),
      '', 'Complaint as submitted', row.complaint,
    ];
    if (row.recorded_copy) lines.push('', 'Complaint as recorded by the grievance officer', row.recorded_copy);
    if (row.resolution) lines.push('', 'Resolution', row.resolution);
    element('receiptText').textContent = lines.join('\n');
    element('complaintReceipt').hidden = false;
    element('trackingReminder').hidden = !row.trackingCode;
    status.textContent = row.trackingCode ? 'Complaint received. Your acknowledgement is below.' : 'Complaint found.';
    if (row.trackingCode) form.reset();
  } catch (error) {
    status.textContent = error.message || 'The complaint service is unavailable. Contact support.';
  } finally {
    button.disabled = false;
  }
}

element('fileComplaint').onsubmit = event => {
  event.preventDefault();
  void submit(event.currentTarget,{action:'file',complaint:element('complaint').value});
};
element('trackComplaint').onsubmit = event => {
  event.preventDefault();
  void submit(event.currentTarget,{action:'track',reference:element('reference').value.trim(),trackingCode:element('trackingCode').value.trim()});
};
element('downloadReceipt').onclick = () => {
  const url = URL.createObjectURL(new Blob([element('receiptText').textContent],{type:'text/plain;charset=utf-8'}));
  const link = Object.assign(document.createElement('a'),{href:url,download:'epic-invites-complaint.txt'});
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
};

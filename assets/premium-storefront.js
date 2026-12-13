const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
const heroArt = document.querySelector('.hero-art');
const intro = heroArt.querySelector('.temple-intro');
const dialog = document.getElementById('templateSuggestion');
const form = dialog.querySelector('form');
const feedback = dialog.querySelector('[role="status"]');
const submit = form.querySelector('[type="submit"]');
let selectedTemplate;
let pending = false;

try {
  if (!motionPreference.matches && document.getElementById('homePage').classList.contains('active') &&
    !sessionStorage.getItem('epic-premium-intro-v1')) {
    sessionStorage.setItem('epic-premium-intro-v1','1');
    heroArt.classList.add('intro-on');
    intro.addEventListener('animationend',event => {
      if (event.target === intro) heroArt.classList.remove('intro-on');
    });
  }
} catch {
  // When browser storage is unavailable, skip the opening sequence.
}

if (matchMedia('(hover: hover) and (pointer: fine)').matches) {
  let frame = 0;
  heroArt.addEventListener('pointermove',event=>{
    if (motionPreference.matches || frame) return;
    frame = requestAnimationFrame(()=>{
      frame = 0;
      const rect = heroArt.getBoundingClientRect();
      heroArt.style.setProperty('--mx',((event.clientX-rect.left)/rect.width-.5)*5+'deg');
      heroArt.style.setProperty('--my',((event.clientY-rect.top)/rect.height-.5)*-4+'deg');
    });
  });
  heroArt.addEventListener('pointerleave',()=>{
    cancelAnimationFrame(frame);
    frame = 0;
    heroArt.style.removeProperty('--mx');
    heroArt.style.removeProperty('--my');
  });
}

if ('IntersectionObserver' in window && !motionPreference.matches) {
  const observer = new IntersectionObserver(entries=>{
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.add('reveal-now');
      observer.unobserve(entry.target);
    }
  },{threshold:.12});
  const watch = ()=>{
    const nodes = document.querySelectorAll('.page.active :is(.section-head,.category-card,.template-card)');
    nodes.forEach((node,index)=>{
      if (node.classList.contains('reveal-now')) return;
      node.style.setProperty('--reveal-delay',Math.min(index%3*45,90)+'ms');
      observer.observe(node);
    });
  };
  document.addEventListener('epic:catalogue',watch);
  document.addEventListener('epic:page',watch);
  watch();
}

function loadEditorFonts() {
  if (document.getElementById('editorPage')?.classList.contains('active')) {
    const legacy = document.getElementById('legacyEditorFonts');
    if (legacy && !legacy.hasAttribute('href')) legacy.href = legacy.dataset.href;
  }
}
document.addEventListener('epic:page',loadEditorFonts);
loadEditorFonts();

document.getElementById('copyrightYear').textContent=String(new Date().getFullYear());
document.addEventListener('click',event=>{
  const trigger=event.target.closest('[data-suggestion-id]');
  if (!trigger || pending) return;
  selectedTemplate=trigger.dataset.suggestionId;
  document.getElementById('suggestionTemplate').textContent=trigger.dataset.suggestionTitle;
  form.reset();
  feedback.textContent='';
  submit.disabled=false;
  dialog.showModal();
  form.elements.message.focus();
});
dialog.querySelector('.suggestion-close').addEventListener('click',()=>dialog.close());
form.addEventListener('submit',async event=>{
  event.preventDefault();
  if (pending || !selectedTemplate) return;
  const fields=new FormData(form);
  pending=true;
  submit.disabled=true;
  feedback.textContent='Sending…';
  try {
    const response=await fetch('/api/template-suggestion',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({templateId:selectedTemplate,message:fields.get('message'),name:fields.get('name'),
        contact:fields.get('contact'),website:fields.get('website')}),
    });
    if (!response.ok) {
      const result=await response.json();
      throw new Error(result.error || 'Could not submit your suggestion.');
    }
    form.reset();
    feedback.textContent='Thank you. Your suggestion was received.';
  } catch (error) {
    submit.disabled=false;
    feedback.textContent=error instanceof TypeError ? 'Connection unavailable. Try again.' : error.message;
  } finally {
    pending=false;
  }
});

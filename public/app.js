// Small extras. Adding, finishing and searching work without this file.
document.addEventListener('submit', (e) => {
  const question = e.target.dataset.confirm;
  if (question && !window.confirm(question)) e.preventDefault();
});

document.addEventListener('change', async (e) => {
  if (e.target.matches('[data-autosubmit]')) { e.target.form.submit(); return; }
  const box = e.target.closest('[data-photo]');
  if (!box || !e.target.files[0]) return;
  try {
    // Redrawing shrinks the photo and drops hidden details like where it was taken.
    const img = await createImageBitmap(e.target.files[0]);
    const scale = Math.min(1, 1800 / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.width * scale);
    canvas.height = Math.round(img.height * scale);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => { canvas.toBlob(resolve, 'image/jpeg', 0.85); });
    const res = await fetch(`/photo/${box.dataset.photo}`, { method: 'POST', body: blob, headers: { 'Content-Type': 'image/jpeg' } });
    if (!res.ok) throw new Error((await res.json()).error);
    window.location.reload();
  } catch (err) {
    window.alert(err.message || "That photo couldn't be used. Try a JPEG or PNG.");
  }
});

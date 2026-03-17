const form = document.getElementById("outfitForm");
const resultText = document.getElementById("resultText");
const linkCards = document.getElementById("linkCards");
const previewWrap = document.getElementById("previewWrap");

function normalizeUrl(url) {
  return url.replace(/[),.]+$/g, "");
}

function guessLabel(url, index) {
  const lower = url.toLowerCase();
  if (lower.includes("tbm=isch") || lower.includes("images.google")) {
    return `Image search ${index + 1}`;
  }
  if (lower.includes("amazon") || lower.includes("noon") || lower.includes("shopping")) {
    return `Shopping link ${index + 1}`;
  }
  return `Recommended link ${index + 1}`;
}

function extractLinks(text) {
  const links = [];
  const seen = new Set();

  const markdownRegex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
  for (const match of text.matchAll(markdownRegex)) {
    const title = match[1].trim();
    const url = normalizeUrl(match[2].trim());
    if (!seen.has(url)) {
      links.push({ title, url });
      seen.add(url);
    }
  }

  const urlRegex = /https?:\/\/[^\s]+/g;
  for (const match of text.matchAll(urlRegex)) {
    const url = normalizeUrl(match[0].trim());
    if (!seen.has(url)) {
      links.push({ title: "", url });
      seen.add(url);
    }
  }

  return links;
}

function renderLinks(text) {
  const links = extractLinks(text);

  if (!links.length) {
    linkCards.innerHTML =
      '<p class="muted">No links detected in the model output.</p>';
    return;
  }

  linkCards.innerHTML = "";
  links.forEach((link, index) => {
    const card = document.createElement("article");
    card.className = "link-card";

    const title = document.createElement("h4");
    title.textContent = link.title || guessLabel(link.url, index);

    const meta = document.createElement("p");
    meta.className = "link-url";
    meta.textContent = link.url;

    const actions = document.createElement("div");
    actions.className = "link-actions";

    const openButton = document.createElement("a");
    openButton.href = link.url;
    openButton.target = "_blank";
    openButton.rel = "noopener noreferrer";
    openButton.textContent = "Open";
    openButton.className = "open-link";

    actions.appendChild(openButton);
    card.appendChild(title);
    card.appendChild(meta);
    card.appendChild(actions);
    linkCards.appendChild(card);
  });
}

function renderPreview(data) {
  const previewImageDataUrl = data.previewImageDataUrl;
  const previewError = data.previewError;

  if (previewImageDataUrl) {
    previewWrap.innerHTML = "";
    const img = document.createElement("img");
    img.src = previewImageDataUrl;
    img.alt = "Generated outfit preview";
    img.className = "preview-image";
    previewWrap.appendChild(img);
    return;
  }

  if (previewError) {
    previewWrap.innerHTML = `<p class="muted">${previewError}</p>`;
    return;
  }

  previewWrap.innerHTML =
    '<p class="muted">Preview was not requested for this run.</p>';
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  resultText.textContent = "Generating suggestion...";
  linkCards.innerHTML =
    '<p class="muted">Preparing links view...</p>';
  previewWrap.innerHTML =
    '<p class="muted">Generating preview image...</p>';

  const formData = new FormData(form);
  const previewCheckbox = form.querySelector('input[name="generatePreview"]');
  const shouldGeneratePreview = previewCheckbox?.checked ?? false;
  formData.set("generatePreview", shouldGeneratePreview ? "true" : "false");

  try {
    const response = await fetch("/api/suggest-outfit", {
      method: "POST",
      body: formData,
    });

    const data = await response.json();

    if (!response.ok) {
      resultText.textContent = data.error ?? "Something went wrong.";
      return;
    }

    const suggestion = data.suggestion ?? "No suggestion returned.";
    resultText.textContent = suggestion;
    renderLinks(suggestion);
    renderPreview(data);
  } catch (error) {
    console.error(error);
    resultText.textContent = "Network error. Please try again.";
    linkCards.innerHTML =
      '<p class="muted">No links available due to network error.</p>';
    previewWrap.innerHTML =
      '<p class="muted">No preview image available due to network error.</p>';
  }
});

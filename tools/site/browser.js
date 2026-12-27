/** Runs in the docs site. Shows one page at a time, from the address, and remembers the last one. */
const LAST = 'guard-docs-last';
const ZOOMED_WIDTH = 1200;

const contents = document.getElementById('contents');
const bar = document.getElementById('bar');
const start = document.getElementById('go');
const articles = [...document.querySelectorAll('article')];

// Storage throws when a browser blocks it. The site works without.
const remember = (id) => {
  try {
    localStorage.setItem(LAST, id);
  } catch {
    // Nothing is remembered.
  }
};
const lastRead = () => {
  try {
    return articles.find(({ id }) => id === localStorage.getItem(LAST));
  } catch {
    return undefined;
  }
};
const address = () => {
  try {
    return decodeURIComponent(location.hash.slice(1));
  } catch {
    return '';
  }
};

let shown;
function show() {
  const target = address();
  const article = articles.find(({ id }) => id === target.split('--')[0]);
  const samePage = shown === article?.id;
  shown = article?.id;

  contents.hidden = Boolean(article);
  bar.hidden = !article;
  for (const each of articles) each.hidden = each !== article;

  if (article) {
    bar.lastElementChild.textContent = article.dataset.title;
    remember(article.id);
  } else {
    const last = lastRead();
    if (last) {
      start.href = `#${last.id}`;
      start.textContent = `Continue: ${last.dataset.title}`;
    }
  }

  const isHeading = target.includes('--');
  const heading = isHeading && document.getElementById(target);
  if (heading) heading.scrollIntoView();
  else if (!samePage || !isHeading) scrollTo(0, 0);
}

/** On a phone, each cell of a wide table shows the name of its column. */
for (const cell of document.querySelectorAll('.stack td')) {
  cell.dataset.label = cell.closest('table').rows[0].cells[cell.cellIndex].textContent;
}

for (const button of document.querySelectorAll('.map button')) {
  button.onclick = ({ offsetX, offsetY }) => {
    const before = button.offsetWidth;
    const zoomed = button.closest('.map').classList.toggle('zoomed');
    if (!zoomed) return;
    const frame = button.parentElement;
    frame.scrollLeft = (offsetX / before) * ZOOMED_WIDTH - frame.offsetWidth / 2;
    scrollBy(0, offsetY * (button.offsetWidth / frame.offsetWidth - 1));
  };
}

addEventListener('hashchange', show);
show();

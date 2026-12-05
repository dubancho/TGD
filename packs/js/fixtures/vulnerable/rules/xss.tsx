export function render(el: HTMLElement, comment: { body: string }, params: URLSearchParams) {
  el.innerHTML = comment.body; // ✗
  el.innerHTML += `<p>${params.get('q')}</p>`; // ✗
  el.insertAdjacentHTML('beforeend', '<li>' + comment.body + '</li>'); // ✗
  document.write(params.get('banner') ?? ''); // ✗
}

export const Comment = ({ html }: { html: string }) => (
  <div dangerouslySetInnerHTML={{ __html: html }} /> // ✗
);

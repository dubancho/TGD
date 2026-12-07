import DOMPurify from 'dompurify';

export function render(el: HTMLElement, comment: { body: string }) {
  el.textContent = comment.body;
  el.innerHTML = '';
  el.innerHTML = DOMPurify.sanitize(comment.body);
  el.insertAdjacentHTML('beforeend', '<li class="empty">Sin resultados</li>');
}

export const Comment = ({ html, text }: { html: string; text: string }) => (
  <>
    <p>{text}</p>
    <div dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(html) }} />
    <div dangerouslySetInnerHTML={{ __html: '<hr/>' }} />
  </>
);

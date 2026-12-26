function normalize(text) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function matches(query, values) {
  const haystack = normalize(values.filter(Boolean).join(" "));
  return normalize(query.trim()).split(/\s+/).every(word => haystack.includes(word));
}

export function storyMatches(query, post) {
  const body = document.createElement("template");
  body.innerHTML = post.body_html || "";
  return matches(query, [
    post.title, post.city, post.subtitle, post.excerpt, body.content.textContent,
    ...post.categories.map(item => item.name), ...post.tags.map(item => item.name),
    ...(post.places || []), ...(post.gallery || []).map(item => item.caption)
  ]);
}

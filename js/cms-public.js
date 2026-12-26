import { sanitizeRichText } from "./rich-text.js";
import { storyMatches } from "./search.js";
import { escapeHtml, formatDate, hasSupabaseConfig, postUrl, supabase } from "./supabase-client.js";

const listEl = document.querySelector("[data-public-posts]");
const detailEl = document.querySelector("[data-post-detail]");
const mapEl = document.querySelector("[data-world-map]");
const homeJournalEl = document.querySelector("[data-home-journal]");
let leaflet;

if (!hasSupabaseConfig()) {
  for (const target of [homeJournalEl, listEl, detailEl, mapEl]) {
    if (target) target.innerHTML = '<p class="admin-message">The journal is temporarily unavailable.</p>';
  }
} else {
  if (homeJournalEl) initHomeJournal();
  if (listEl) initPublicList();
  if (detailEl) initPostDetail();
  if (mapEl) initMap();
}

function publishedPostsQuery() {
  const now = new Date().toISOString();
  return supabase
    .from("posts")
    .select("*, post_categories(categories(*)), post_tags(tags(*))")
    .eq("status", "published")
    .or(`published_at.is.null,published_at.lte.${now}`)
    .order("published_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: false });
}

function normalizePost(post) {
  return {
    ...post,
    categories: post.categories || (post.post_categories || []).map((item) => item.categories).filter(Boolean),
    tags: post.tags || (post.post_tags || []).map((item) => item.tags).filter(Boolean)
  };
}

async function initHomeJournal() {
  const { data, error } = await publishedPostsQuery();
  if (error) {
    homeJournalEl.innerHTML = `<p class="admin-message">The journal is temporarily unavailable.</p>`;
    return;
  }
  const posts = await withSignedMedia((data || []).slice(0, 4).map(normalizePost));
  renderHomeJournal(posts);
}

function renderHomeJournal(posts) {
  if (!posts.length) {
    homeJournalEl.innerHTML = `<p class="admin-message">No published journal posts yet.</p>`;
    return;
  }
  const [featured, ...secondary] = posts;
  const featuredImage = featured.featured_image_url || "/images/now-roaming-hero.png";
  homeJournalEl.innerHTML = `
    <a class="feature-post" href="${postUrl(featured)}" style="--post-cover: url('${escapeAttribute(featuredImage)}')">
      <article>
        <div class="post-meta">
          <span>${formatDate(featured.published_at || featured.created_at)}</span>
          <span>${featured.reading_time_minutes || 1} min read</span>
        </div>
        ${categoryTags(featured)}
        <h3>${escapeHtml(featured.title)}</h3>
        <p>${escapeHtml(featured.excerpt || featured.subtitle || "")}</p>
      </article>
    </a>
    <div class="post-list">
      ${secondary.slice(0, 3).map(cardTemplate).join("")}
    </div>
  `;
}

async function initPublicList() {
  const searchInput = document.querySelector("[data-public-search]");
  const categorySelect = document.querySelector("[data-public-category]");
  const tagSelect = document.querySelector("[data-public-tag]");
  const [{ data, error }, stops] = await Promise.all([publishedPostsQuery(), selectCheckIns()]);

  if (error) {
    listEl.innerHTML = `<p class="admin-message">The journal is temporarily unavailable.</p>`;
    return;
  }

  const posts = await withSignedMedia((data || []).map(normalizePost));
  for (const post of posts) {
    post.places = (stops.data || []).filter(stop => stop.related_post_slug === post.slug).map(stop => stop.location_name);
  }
  hydrateFilters(posts, categorySelect, tagSelect);
  searchInput.value = new URLSearchParams(location.search).get("q") || "";
  if (location.hash === "#search") searchInput.focus();
  const render = () => renderList(posts, searchInput.value, categorySelect.value, tagSelect.value);
  [searchInput, categorySelect, tagSelect].forEach((control) => control.addEventListener("input", render));
  render();
}

function hydrateFilters(posts, categorySelect, tagSelect) {
  const categories = new Map();
  const tags = new Map();
  posts.forEach((post) => {
    (post.categories || []).forEach((category) => categories.set(category.slug, category.name));
    (post.tags || []).forEach((tag) => tags.set(tag.slug, tag.name));
  });
  categorySelect.insertAdjacentHTML("beforeend", [...categories].map(([slug, name]) => `<option value="${escapeHtml(slug)}">${escapeHtml(name)}</option>`).join(""));
  tagSelect.insertAdjacentHTML("beforeend", [...tags].map(([slug, name]) => `<option value="${escapeHtml(slug)}">${escapeHtml(name)}</option>`).join(""));
}

function renderList(posts, query, categorySlug, tagSlug) {

  const filtered = posts.filter((post) => {
    const matchesQuery = storyMatches(query, post);
    const matchesCategory = !categorySlug || (post.categories || []).some((category) => category.slug === categorySlug);
    const matchesTag = !tagSlug || (post.tags || []).some((tag) => tag.slug === tagSlug);
    return matchesQuery && matchesCategory && matchesTag;
  });

  document.querySelector("[data-result-count]").textContent = `${filtered.length} ${filtered.length === 1 ? "story" : "stories"}`;
  listEl.innerHTML = filtered.length
    ? filtered.map(cardTemplate).join("")
    : `<p class="admin-message">No stories found. Try another city or remove a filter.</p>`;
}

function cardTemplate(post) {
  const cover = post.featured_image_url ? `<img class="post-card-image" src="${escapeHtml(post.featured_image_url)}" alt="" loading="lazy">` : "";
  return `
    <a class="post-card${post.featured_image_url ? " has-image" : ""}" href="${postUrl(post)}">
      ${cover}
      <article>
        <div class="post-meta">
          <span>${formatDate(post.published_at || post.created_at)}</span>
          <span>${post.reading_time_minutes || 1} min read</span>
        </div>
        ${post.city ? `<p class="post-city">${escapeHtml(post.city)}</p>` : ""}
        ${categoryTags(post)}
        <h3>${escapeHtml(post.title)}</h3>
        <p>${escapeHtml(post.excerpt || post.subtitle || "")}</p>
      </article>
    </a>
  `;
}

function categoryTags(post) {
  const categories = (post.categories || []).map((category) => `<span>${escapeHtml(category.name)}</span>`).join("");
  return categories ? `<div class="category-tags">${categories}</div>` : "";
}

async function initPostDetail() {
  const params = new URLSearchParams(location.search);
  const slug = postSlugFromLocation(params);
  const previewId = params.get("preview");
  const { post, error } = previewId ? await fetchPreviewPost(previewId) : await fetchPublishedPostBySlug(slug);

  if (error || !post) {
    detailEl.innerHTML = `<header class="post-hero"><p class="eyebrow">Journal</p><h1>Post not found</h1><p>This post is not published yet, or the address has changed.</p><p><a class="button" href="/blog/">Return to Journal</a></p></header>`;
    return;
  }

  document.title = `${post.seo_title || post.title} | Now Roaming`;
  setMeta("description", post.seo_description || post.meta_description || post.excerpt || "");
  setMeta("og:title", post.social_title || post.seo_title || post.title, "property");
  setMeta("og:description", post.social_description || post.seo_description || post.meta_description || post.excerpt || "", "property");
  setMeta("og:image", post.social_image_url || post.og_image_url || post.featured_image_url || "", "property");
  setMeta("twitter:title", post.social_title || post.seo_title || post.title);
  setMeta("twitter:description", post.social_description || post.seo_description || post.meta_description || post.excerpt || "");
  setMeta("twitter:image", post.social_image_url || post.og_image_url || post.featured_image_url || "");

  const mediaMap = await signedPublishedMediaMap(post, Boolean(previewId));
  const postWithMedia = applySignedMedia(post, mediaMap);
  const related = await withSignedMedia(await fetchRelated(postWithMedia));
  detailEl.innerHTML = detailTemplate(postWithMedia, related);
}

async function fetchRelated(post) {
  if ((post.related_post_ids || []).length) {
    const { data } = await publishedPostsQuery().in("id", post.related_post_ids).limit(3);
    if ((data || []).length) return data.map(normalizePost);
  }
  const tagSlugs = (post.tags || []).map((tag) => tag.slug);
  const categorySlugs = (post.categories || []).map((category) => category.slug);
  const { data } = await publishedPostsQuery().neq("id", post.id).limit(6);
  return (data || []).map(normalizePost)
    .filter((candidate) => {
      return (candidate.tags || []).some((tag) => tagSlugs.includes(tag.slug)) ||
        (candidate.categories || []).some((category) => categorySlugs.includes(category.slug));
    })
    .slice(0, 3);
}

function detailTemplate(post, related) {
  const categories = (post.categories || []).map((category) => `<span>${escapeHtml(category.name)}</span>`).join("");
  const tags = (post.tags || []).map((tag) => `<span>${escapeHtml(tag.name)}</span>`).join("");
  const attachments = (post.attachments || []).map((file) => `<a class="button secondary" href="${escapeHtml(file.url)}" download>${escapeHtml(file.name || "Download")}</a>`).join("");
  const gallery = (post.gallery || []).map(item => {
    const url = escapeHtml(item.url);
    const media = item.type?.startsWith("video/") || /\.(mov|webm|mp4)(\?|$)/i.test(item.url)
      ? `<video controls playsinline preload="metadata" src="${url}"></video>`
      : `<img src="${url}" alt="${escapeHtml(item.alt || "")}" loading="lazy">`;
    return `<figure>${media}<figcaption>${escapeHtml(item.caption || "")}</figcaption></figure>`;
  }).join("");
  const relatedHtml = related.length ? `
    <section class="related-posts">
      <h2>Related posts</h2>
      <div class="post-list">${related.map(cardTemplate).join("")}</div>
    </section>
  ` : "";
  return `
    <header class="post-hero">
      <p class="eyebrow">${escapeHtml(post.city || post.author || "Journal")}</p>
      <h1>${escapeHtml(post.title)}</h1>
      ${categories || tags ? `<div class="category-tags">${categories}${tags}</div>` : ""}
      <div class="post-meta">
        <span>${formatDate(post.published_at || post.publish_at || post.created_at)}</span>
        <span>${post.reading_time_minutes || 1} min read</span>
      </div>
      <p>${escapeHtml(post.excerpt || post.subtitle || "")}</p>
    </header>
    ${post.featured_image_url ? `<img class="post-featured-image" src="${escapeHtml(post.featured_image_url)}" alt="" loading="eager">` : ""}
    <div class="post-body">${sanitizeRichText(post.body_html || "")}</div>
    ${gallery ? `<div class="image-gallery">${gallery}</div>` : ""}
    ${attachments ? `<div class="attachment-list">${attachments}</div>` : ""}
    ${relatedHtml}
  `;
}

async function initMap() {
  const card = document.querySelector("[data-map-card]");
  const timeline = document.querySelector("[data-map-timeline]");
  const L = await loadLeaflet();
  if (!L) {
    mapEl.innerHTML = `<p class="admin-message">The interactive route map could not load. Please refresh the page.</p>`;
    return;
  }
  const { data, error } = await selectCheckIns();
  if (error) {
    mapEl.innerHTML = `<p class="admin-message">The route map is temporarily unavailable.</p>`;
    return;
  }
  const checkins = (data || [])
    .map(normalizeCheckin)
    .filter((item) => Number.isFinite(item.latitude) && Number.isFinite(item.longitude))
    .sort((a, b) => new Date(a.visited_at) - new Date(b.visited_at) || a.sort_order - b.sort_order || new Date(a.created_at) - new Date(b.created_at));
  if (!checkins.length) {
    mapEl.innerHTML = `<p class="admin-message">No public check-ins yet.</p>`;
    if (timeline) timeline.innerHTML = "";
    return;
  }
  const media = await signedPublishedMediaMap({ gallery: checkins.flatMap(item => [item.cover_image_url, ...item.photos]) });
  checkins.forEach(stop => {
    stop.cover_image_url = media.get(stop.cover_image_url) || stop.cover_image_url;
    stop.photos = stop.photos.map(photo => {
      const url = photo.url || photo;
      return { alt: photo.alt, url: media.get(url) || url };
    }).filter(photo => photo.url !== stop.cover_image_url);
  });
  renderLeafletMap(L, mapEl, card, timeline, checkins);
}

async function fetchPublishedPostBySlug(slug) {
  const now = new Date().toISOString();
  const { data, error } = await supabase
    .from("posts")
    .select("*, post_categories(categories(*)), post_tags(tags(*))")
    .eq("slug", slug)
    .eq("status", "published")
    .or(`published_at.is.null,published_at.lte.${now}`)
    .maybeSingle();
  return { post: data ? normalizePost(data) : null, error };
}

async function fetchPreviewPost(id) {
  const { data: session } = await supabase.auth.getSession();
  if (!session.session) return { post: null, error: new Error("Preview requires admin session.") };
  const { data, error } = await supabase
    .from("posts")
    .select("*, post_categories(categories(*)), post_tags(tags(*))")
    .eq("id", id)
    .maybeSingle();
  return { post: data ? normalizePost(data) : null, error };
}

async function selectCheckIns() {
  const query = (table) => supabase.from(table).select("*").eq("is_public", true).order("visited_at", { ascending: true });
  const first = await query("check_ins");
  if (!first.error) return first;
  return query("checkins");
}

function checkinCard(checkin) {
  const photos = checkin.photos.length
    ? `<div class="map-card-gallery">${checkin.photos.map((photo) => `<img src="${escapeHtml(photo.url || photo)}" alt="${escapeHtml(photo.alt || "")}" loading="lazy">`).join("")}</div>`
    : "";
  return `
    ${checkin.cover_image_url ? `<img src="${escapeHtml(checkin.cover_image_url)}" alt="" loading="lazy">` : ""}
    <p class="eyebrow">${formatDate(checkin.visited_at)}</p>
    <h2>${escapeHtml(checkin.location_name)}</h2>
    <p>${escapeHtml(checkin.journal_note || "")}</p>
    ${photos}
    ${checkin.related_post_slug ? `<a class="button" href="${postUrl({slug: checkin.related_post_slug})}">Read the article</a>` : ""}
  `;
}

function postSlugFromLocation(params) {
  const querySlug = params.get("slug");
  if (querySlug) return querySlug;
  const path = location.pathname.replace(/\/$/, "");
  if (path === "/blog/post" || path === "/blog/post.html" || path === "/blog") return "";
  return decodeURIComponent(path.replace(/^\/blog\//, ""));
}

function escapeAttribute(value) {
  return escapeHtml(String(value || "").replace(/[\x22\x27]/g, encodeURIComponent));
}

async function withSignedMedia(posts) {
  return Promise.all(posts.map(async (post) => {
    const mediaMap = await signedPublishedMediaMap(post);
    return applySignedMedia(post, mediaMap);
  }));
}

function normalizeCheckin(checkin) {
  const photos = Array.isArray(checkin.photos) ? checkin.photos : [];
  const cover = checkin.cover_image_url ? [{ url: checkin.cover_image_url }] : [];
  return {
    ...checkin,
    visited_at: String(checkin.visited_at).slice(0, 10),
    latitude: Number(checkin.latitude),
    longitude: Number(checkin.longitude),
    photos: photos.length ? photos : cover
  };
}

async function loadLeaflet() {
  if (leaflet) return leaflet;
  try {
    leaflet = await import("/vendor/leaflet/leaflet-src.esm.js");
    return leaflet;
  } catch (error) {
    logMapError(error);
    return null;
  }
}

function logMapError(error) {
  if (["localhost", "127.0.0.1"].includes(location.hostname)) {
    console.error("Now Roaming map error:", error);
  }
}

function renderLeafletMap(L, container, card, timeline, stops) {
  container.innerHTML = "";
  const map = L.map(container, { scrollWheelZoom: false });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
  }).addTo(map);
  const points = stops.map(stop => [stop.latitude, stop.longitude]);
  const route = L.polyline(points, { color: "#9e481d", weight: 4, opacity: 0.9 }).addTo(map);
  const last = stops.length - 1;
  const label = i => last === 0 ? "Only stop" : i === 0 ? "Start" : i === last ? "End" : `Stop ${i + 1}`;
  const summary = container.closest("section").querySelector("[data-route-summary]");
  summary.textContent = last ? `${stops[0].location_name} → ${stops[last].location_name} · ${stops.length} stops` : stops[0].location_name;
  const fit = () => map.fitBounds(route.getBounds(), { padding: [42, 42], maxZoom: 12 });
  const reset = document.createElement("button");
  reset.type = "button";
  reset.textContent = "Show full route";
  reset.addEventListener("click", fit);
  summary.append(reset);
  timeline.innerHTML = stops.map((stop, i) => `
    <button type="button" class="checkin-timeline-item">
      <span>${label(i)} · ${formatDate(stop.visited_at)}</span>
      <strong>${escapeHtml(stop.location_name)}</strong>
    </button>`).join("");
  const markers = stops.map((stop, i) => {
    const icon = L.divIcon({
      className: "route-marker", iconSize: [32, 32], iconAnchor: [16, 16], html: String(i + 1)
    });
    const marker = L.marker(points[i], { icon, title: `${label(i)} · ${stop.location_name}` }).addTo(map);
    marker.on("click", () => select(i));
    timeline.children[i].addEventListener("click", () => {
      select(i);
      map.setView(points[i], Math.max(map.getZoom(), 9));
      card.scrollIntoView({ block: "nearest" });
    });
    return marker;
  });
  function select(index) {
    card.innerHTML = checkinCard(stops[index]);
    markers.forEach((marker, i) => {
      marker.getElement().classList.toggle("selected", i === index);
      marker.setZIndexOffset(i === index ? 500 : 0);
      timeline.children[i].setAttribute("aria-pressed", String(i === index));
    });
  }
  fit();
  select(0);
  new ResizeObserver(() => map.invalidateSize()).observe(container);
}

function setMeta(name, content, attr = "name") {
  const meta = document.querySelector(`meta[${attr}="${name}"]`);
  if (meta && content) meta.setAttribute("content", content);
}

async function signedPublishedMediaMap(post, preview = false) {
  const haystack = [
    post.featured_image_url,
    post.og_image_url,
    post.social_image_url,
    post.body_html,
    JSON.stringify(post.gallery || []),
    JSON.stringify(post.attachments || [])
  ].filter(Boolean).join(" ");
  if (!haystack.includes("/storage/v1/object/")) return new Map();
  const query = supabase.from("media").select("url,path");
  const { data } = await (preview ? query : query.eq("is_public", true));
  const referenced = (data || []).filter((item) => item.url && haystack.includes(item.url));
  const entries = await Promise.all(referenced.map(async (item) => {
    const { data: signed } = await supabase.storage.from("media").createSignedUrl(item.path, 60 * 60);
    return [item.url, signed?.signedUrl || item.url];
  }));
  return new Map(entries);
}

function applySignedMedia(post, mediaMap) {
  const replace = (value) => {
    let output = value || "";
    mediaMap.forEach((signedUrl, storedUrl) => {
      output = output.split(storedUrl).join(signedUrl);
    });
    return output;
  };
  return {
    ...post,
    featured_image_url: replace(post.featured_image_url),
    og_image_url: replace(post.og_image_url),
    social_image_url: replace(post.social_image_url),
    body_html: replace(post.body_html),
    gallery: (post.gallery || []).map((item) => ({
      ...item,
      url: replace(item.url)
    })),
    attachments: (post.attachments || []).map((item) => ({
      ...item,
      url: replace(item.url)
    }))
  };
}

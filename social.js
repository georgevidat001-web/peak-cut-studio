const $ = (selector) => document.querySelector(selector);
const state = {
  client: null,
  user: null,
  profile: null,
  activeConversation: null,
  activeProfile: null,
  activeChannel: null,
  feedMode: "public",
  feedPreferences: { more: [], less: [] },
  view: "discover",
  studioVisibility: null,
  feedRequestId: 0,
  conversationLoadId: 0,
  blockedLoadId: 0,
  messageLoadId: 0,
  activeCreatorProfile: null,
  creatorSearchRequestId: 0,
};
const liveState = {
  hostRoom: null,
  hostStream: null,
  hostChannel: null,
  hostPeers: new Map(),
  pendingHostIce: new Map(),
  viewer: null,
  heartbeatTimer: null,
  roomRefreshTimer: null,
  processedSignals: new Set(),
  roomRequestId: 0,
};
const supabaseScript = {
  src: "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.js",
  integrity: "sha384-8iyj9fdzaHyaEbnrpV+/XO7DfQDpyCLUCXjvf8ZUSCdo2V6Tl2aFEkgp+PKsaN+p",
};
const FEED_COMMON_WORDS = new Set(["and", "are", "for", "from", "have", "into", "the", "this", "that", "with", "you", "your", "video", "edit", "peak", "cut"]);

const navButtons = {
  studio: $("#nav-studio"),
  discover: $("#nav-discover"),
  messages: $("#nav-messages"),
};

function setStatus(element, message, isError = false) {
  element.textContent = message;
  element.dataset.state = isError ? "error" : "info";
}

function setView(name) {
  if (state.view === "studio" && name !== "studio") {
    state.studioVisibility = {
      create: $("#create-screen").hidden,
      results: $("#results-screen").hidden,
    };
  }
  if (name === "studio") {
    const saved = state.studioVisibility || { create: false, results: true };
    $("#create-screen").hidden = saved.create;
    $("#results-screen").hidden = saved.results;
  } else {
    $("#create-screen").hidden = true;
    $("#results-screen").hidden = true;
  }
  state.view = name;
  $("#discover-screen").hidden = name !== "discover";
  $("#messages-screen").hidden = name !== "messages";
  Object.entries(navButtons).forEach(([view, button]) => {
    const active = view === name;
    button.classList.toggle("is-active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  if (name !== "studio") window.requestAnimationFrame(() => window.scrollTo(0, 0));
}

function toggleAccountPanel(forceOpen) {
  const panel = $("#account-panel");
  const open = typeof forceOpen === "boolean" ? forceOpen : panel.hidden;
  panel.hidden = !open;
  $("#account-button").setAttribute("aria-expanded", String(open));
  if (open) window.requestAnimationFrame(() => panel.scrollIntoView({ block: "nearest", behavior: "smooth" }));
}

function showAuthMode(mode) {
  const signIn = mode === "sign-in";
  $("#sign-in-form").hidden = !signIn;
  $("#sign-up-form").hidden = signIn;
  $("#show-sign-in").classList.toggle("is-active", signIn);
  $("#show-sign-up").classList.toggle("is-active", !signIn);
  $("#show-sign-in").setAttribute("aria-pressed", String(signIn));
  $("#show-sign-up").setAttribute("aria-pressed", String(!signIn));
  if (!$("#sign-in-email").disabled) setStatus($("#auth-status"), "");
}

function setAuthFormsEnabled(enabled) {
  document.querySelectorAll("#sign-in-form input, #sign-in-form button, #sign-up-form input, #sign-up-form button")
    .forEach((control) => { control.disabled = !enabled; });
}

function makeButton(label, className, action) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.textContent = label;
  button.addEventListener("click", action);
  return button;
}

function addVerifiedBadge(element, profile) {
  if (!profile?.is_verified) return;
  const badge = document.createElement("span");
  badge.className = "verified-badge";
  badge.setAttribute("role", "img");
  badge.setAttribute("aria-label", "Verified creator with more than 5,000 followers");
  badge.title = "Verified creator · 5,001+ followers";
  badge.textContent = "✓";
  element.append(" ", badge);
}

function setCreatorLabel(element, label, profile) {
  element.textContent = label;
  addVerifiedBadge(element, profile);
}

async function closeActiveChannel() {
  if (!state.activeChannel || !state.client) return;
  const channel = state.activeChannel;
  state.activeChannel = null;
  try {
    const result = await state.client.removeChannel(channel);
    if (result !== "ok") console.warn("The message subscription closed with status:", result);
  } catch (error) {
    console.error("The message subscription could not be closed.", error);
    setStatus($("#message-status"), `Live message cleanup failed: ${error.message}`, true);
  }
}

async function setSignedOutUi() {
  await stopLiveSession(true);
  $("#live-privacy-consent").checked = false;
  await closeActiveChannel();
  state.activeConversation = null;
  state.activeProfile = null;
  state.activeCreatorProfile = null;
  state.user = null;
  state.profile = null;
  loadFeedPreferences();
  state.feedMode = "public";
  updateFeedButtons("public");
  $("#account-button").textContent = "Sign in";
  $("#creator-profile-dialog").close();
  $("#live-start-form").hidden = true;
  $("#live-auth-hint").hidden = false;
  setAuthFormsEnabled(true);
  $("#auth-forms").hidden = false;
  $("#account-details").hidden = true;
  $("#video-post-form").hidden = true;
  $("#post-auth-hint").hidden = false;
  $("#feed-following").disabled = true;
  $("#feed-own").hidden = true;
  $("#message-request-form").hidden = true;
  $("#active-conversation").hidden = true;
  $("#conversation-placeholder").hidden = false;
  $("#message-list").replaceChildren();
  setStatus($("#message-status"), "Sign in to message other creators.");
  setStatus($("#backend-status"), "Supabase is connected. Sign in or create an account to post, follow creators, and message.");
  setStatus($("#feed-status"), "");
  loadFeed("public");
  loadConversations();
  loadBlockedUsers();
  loadLiveRooms();
}

async function setSignedInUi(user) {
  const accountChanged = state.user && state.user.id !== user.id;
  if (accountChanged) {
    await stopLiveSession(true);
    $("#live-privacy-consent").checked = false;
    await closeActiveChannel();
    state.activeConversation = null;
    state.activeProfile = null;
    state.feedMode = "public";
    updateFeedButtons("public");
    setFeedEmpty("Loading your account...");
    $("#conversation-list").replaceChildren();
    $("#blocked-list").replaceChildren();
    $("#active-conversation").hidden = true;
    $("#conversation-placeholder").hidden = false;
    $("#message-list").replaceChildren();
  }
  state.user = user;
  state.profile = null;
  $("#live-auth-hint").hidden = true;
  loadFeedPreferences();
  $("#auth-forms").hidden = true;
  $("#account-details").hidden = false;
  $("#video-post-form").hidden = true;
  $("#post-auth-hint").hidden = false;
  $("#post-auth-hint").textContent = "Setting up your creator profile...";
  $("#feed-following").disabled = true;
  $("#feed-own").hidden = true;
  $("#message-request-form").hidden = true;
  $("#account-button").textContent = "My account";

  const { data: profile, error } = await state.client
    .from("profiles")
    .select("id, username, display_name, is_verified")
    .eq("id", user.id)
    .maybeSingle();
  if (state.user?.id !== user.id) return;

  if (error) {
    setStatus($("#auth-status"), `Signed in, but the profile could not be loaded: ${error.message}`, true);
    $("#account-name").textContent = user.email || "Account";
    $("#account-username").textContent = "";
    $("#analytics-summary").replaceChildren();
    $("#analytics-viewers").replaceChildren();
    $("#reveal-view-history").checked = false;
    setStatus($("#backend-status"), "Signed in, but profile setup is incomplete. Check the Supabase profile trigger and migration.", true);
    return;
  }
  if (!profile) {
    setStatus($("#auth-status"), "Your profile is missing. Apply the Peak Cut social database migration, then contact support if it persists.", true);
    setStatus($("#backend-status"), "Your account has no creator profile yet. The social migration may not be applied.", true);
    return;
  }

  state.profile = profile;
  $("#video-post-form").hidden = false;
  $("#post-auth-hint").hidden = true;
  $("#feed-following").disabled = false;
  $("#feed-own").hidden = false;
  $("#message-request-form").hidden = false;
  $("#live-start-form").hidden = false;
  $("#account-name").textContent = profile.display_name;
  setCreatorLabel($("#account-username"), `@${profile.username}`, profile);
  setCreatorLabel($("#account-button"), `@${profile.username}`, profile);
  setStatus($("#auth-status"), "");
  setStatus($("#backend-status"), `Signed in as @${profile.username}. Upload MP4 or WebM videos up to 100 MB.`);
  setStatus($("#message-status"), "Choose a creator username to send a message request.");
  await Promise.all([loadFeed(state.feedMode), loadConversations(), loadBlockedUsers(), loadCreatorAnalytics(), loadLiveRooms()]);
}

function loadSupabaseSdk() {
  return new Promise((resolve, reject) => {
    if (window.supabase && typeof window.supabase.createClient === "function") {
      resolve(window.supabase);
      return;
    }

    const script = document.createElement("script");
    script.src = supabaseScript.src;
    script.integrity = supabaseScript.integrity;
    script.crossOrigin = "anonymous";
    script.onload = () => {
      if (window.supabase && typeof window.supabase.createClient === "function") resolve(window.supabase);
      else reject(new Error("The Supabase library loaded without its client API."));
    };
    script.onerror = () => reject(new Error("Could not load the Supabase browser library. Check the network and content-security policy."));
    document.head.append(script);
  });
}

function isPublicSupabaseKey(key) {
  if (typeof key !== "string") return false;
  if (key.startsWith("sb_publishable_")) return true;
  if (!key.startsWith("eyJ")) return false;
  try {
    const encodedPayload = key.split(".")[1];
    if (!encodedPayload) return false;
    const base64 = encodedPayload.replace(/-/g, "+").replace(/_/g, "/");
    const payload = JSON.parse(atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "=")));
    return payload.role === "anon";
  } catch {
    return false;
  }
}

function makeEmptyState(message) {
  const empty = document.createElement("p");
  empty.className = "empty-state";
  empty.textContent = message;
  return empty;
}

function setFeedEmpty(message) {
  const feed = $("#video-feed");
  feed.replaceChildren(makeEmptyState(message));
}

function getFeedPreferencesKey() {
  return `peak-cut-feed-preferences-v1:${state.user?.id || "visitor"}`;
}

function getFeedPreferenceTerms(video) {
  const words = `${video.title || ""} ${video.caption || ""}`.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || [];
  return [...new Set(words.filter((word) => !FEED_COMMON_WORDS.has(word)))].slice(0, 5);
}

function getFeedPreferenceScore(video) {
  const terms = new Set(getFeedPreferenceTerms(video));
  const scoreFor = (preferences) => preferences.reduce((score, preference) => {
    const creatorMatch = preference.creatorId && preference.creatorId === video.creator_id;
    const sharedTerms = preference.terms.filter((term) => terms.has(term)).length;
    return score + (creatorMatch ? 5 : 0) + sharedTerms;
  }, 0);
  return scoreFor(state.feedPreferences.more) - scoreFor(state.feedPreferences.less);
}

function updateFeedPreferenceSummary() {
  const preferences = state.feedPreferences;
  const count = preferences.more.length + preferences.less.length;
  $("#feed-preferences-summary").textContent = count
    ? `More signals: ${preferences.more.length} · less signals: ${preferences.less.length}`
    : "No choices yet. Adjust the feed from any post.";
  $("#reset-feed-preferences").disabled = count === 0;
}

function loadFeedPreferences() {
  try {
    const raw = window.localStorage.getItem(getFeedPreferencesKey());
    const saved = raw ? JSON.parse(raw) : {};
    const cleanList = (items) => (Array.isArray(items) ? items : [])
      .slice(0, 20)
      .filter((item) => item && typeof item === "object")
      .map((item) => ({
        creatorId: typeof item.creatorId === "string" ? item.creatorId : null,
        terms: Array.isArray(item.terms)
          ? item.terms.filter((term) => typeof term === "string" && /^[\p{L}\p{N}]{3,30}$/u.test(term)).slice(0, 5)
          : [],
      }))
      .filter((item) => item.creatorId || item.terms.length);
    state.feedPreferences = {
      more: cleanList(saved.more),
      less: cleanList(saved.less),
    };
    setStatus($("#feed-preferences-status"), "");
  } catch (error) {
    state.feedPreferences = { more: [], less: [] };
    console.error("Feed preferences could not be loaded.", error);
    setStatus($("#feed-preferences-status"), `Could not load your feed choices: ${error.message}`, true);
  }
  updateFeedPreferenceSummary();
}

function saveFeedPreference(video, direction) {
  const preference = {
    creatorId: video.creator_id || null,
    terms: getFeedPreferenceTerms(video),
  };
  if (!preference.creatorId && !preference.terms.length) {
    setStatus($("#feed-preferences-status"), "This post does not have enough information to tune your feed.", true);
    return;
  }

  const signature = JSON.stringify([preference.creatorId, preference.terms]);
  const next = {
    more: state.feedPreferences.more.filter((item) => JSON.stringify([item.creatorId, item.terms]) !== signature),
    less: state.feedPreferences.less.filter((item) => JSON.stringify([item.creatorId, item.terms]) !== signature),
  };
  next[direction] = [preference, ...next[direction]].slice(0, 20);
  try {
    window.localStorage.setItem(getFeedPreferencesKey(), JSON.stringify(next));
  } catch (error) {
    console.error("Feed preferences could not be saved.", error);
    setStatus($("#feed-preferences-status"), `Could not save your feed choice: ${error.message}`, true);
    return;
  }

  state.feedPreferences = next;
  updateFeedPreferenceSummary();
  setStatus(
    $("#feed-preferences-status"),
    direction === "more" ? "More like this will move higher in your feed." : "Less like this will move lower in your feed.",
  );
  void loadFeed(state.feedMode);
}

function resetFeedPreferences() {
  try {
    window.localStorage.removeItem(getFeedPreferencesKey());
  } catch (error) {
    console.error("Feed preferences could not be reset.", error);
    setStatus($("#feed-preferences-status"), `Could not reset your feed choices: ${error.message}`, true);
    return;
  }
  state.feedPreferences = { more: [], less: [] };
  updateFeedPreferenceSummary();
  setStatus($("#feed-preferences-status"), "Your feed choices have been reset.");
  void loadFeed(state.feedMode);
}

async function loadFeed(mode = state.feedMode) {
  state.feedMode = mode;
  const requestId = ++state.feedRequestId;
  const userId = state.user?.id || null;
  const feed = $("#video-feed");
  if (!state.client) {
    setFeedEmpty("Connect Supabase to load community videos.");
    return;
  }
  if ((mode === "following" || mode === "own") && !state.user) {
    setFeedEmpty("Sign in to see this feed.");
    return;
  }

  setStatus($("#feed-status"), "Loading videos...");
  feed.replaceChildren();

  try {
    let creatorIds = null;
    if (mode === "following") {
      const { data: follows, error: followError } = await state.client
        .from("follows")
        .select("following_id")
        .eq("follower_id", state.user.id);
      if (followError) throw followError;
      if (requestId !== state.feedRequestId || userId !== (state.user?.id || null)) return;
      creatorIds = follows.map((follow) => follow.following_id);
      if (!creatorIds.length) {
        setFeedEmpty("You are not following anyone yet. Explore public videos and follow a creator.");
        setStatus($("#feed-status"), "");
        return;
      }
    }

    let query = state.client
      .from("videos")
      .select("id, creator_id, title, caption, storage_path, visibility, created_at, creator:profiles!videos_creator_id_fkey(id, username, display_name, is_verified), like_count:likes(count)")
      .order("created_at", { ascending: false })
      .limit(30);

    if (mode === "public") query = query.eq("visibility", "public");
    if (mode === "following") query = query.eq("visibility", "public").in("creator_id", creatorIds);
    if (mode === "own") query = query.eq("creator_id", state.user.id);

    const { data: videos, error } = await query;
    if (error) throw error;
    if (requestId !== state.feedRequestId || userId !== (state.user?.id || null)) return;
    if (!videos.length) {
      setFeedEmpty(mode === "own" ? "You have not posted any videos yet." : "No videos to show yet. Be the first to share your work.");
      setStatus($("#feed-status"), "");
      return;
    }

    const orderedVideos = videos
      .map((video, index) => ({ video, index, score: getFeedPreferenceScore(video) }))
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map(({ video }) => video);
    const videoIds = orderedVideos.map((item) => item.id);
    const likedIds = new Set();
    const followingIds = new Set();
    if (state.user) {
      const [likesResult, followsResult] = await Promise.all([
        state.client.from("likes").select("video_id").eq("user_id", state.user.id).in("video_id", videoIds),
        state.client.from("follows").select("following_id").eq("follower_id", state.user.id),
      ]);
      if (likesResult.error) throw likesResult.error;
      if (followsResult.error) throw followsResult.error;
      if (requestId !== state.feedRequestId || userId !== (state.user?.id || null)) return;
      likesResult.data.forEach((like) => likedIds.add(like.video_id));
      followsResult.data.forEach((follow) => followingIds.add(follow.following_id));
    }

    const resolved = await Promise.all(orderedVideos.map(async (item) => {
      const { data, error: urlError } = await state.client.storage.from("videos").createSignedUrl(item.storage_path, 3600);
      return { item, url: data && data.signedUrl, error: urlError };
    }));
    if (requestId !== state.feedRequestId || userId !== (state.user?.id || null)) return;
    let unavailableCount = 0;
    resolved.forEach(({ item, url, error: urlError }) => {
      if (urlError || !url) {
        unavailableCount += 1;
        console.error("Could not create a signed video URL.", urlError);
        return;
      }
      feed.append(createVideoCard(item, url, likedIds.has(item.id), followingIds.has(item.creator_id)));
    });

    if (!feed.childElementCount) {
      setFeedEmpty("These videos could not be opened. Check your Supabase storage policies and files.");
      setStatus($("#feed-status"), unavailableCount ? `${unavailableCount} video file(s) could not be opened.` : "");
      return;
    }
    setStatus($("#feed-status"), unavailableCount ? `${unavailableCount} video file(s) could not be opened; the remaining videos are shown.` : "");

    const sharedVideoId = new URLSearchParams(window.location.search).get("video");
    if (sharedVideoId) {
      const target = document.getElementById(`video-${sharedVideoId}`);
      if (target) window.requestAnimationFrame(() => target.scrollIntoView({ behavior: "smooth", block: "center" }));
    }
  } catch (error) {
    if (requestId !== state.feedRequestId || userId !== (state.user?.id || null)) return;
    console.error("The community feed could not be loaded.", error);
    setFeedEmpty("The community feed could not be loaded.");
    setStatus($("#feed-status"), `Could not load videos: ${error.message}`, true);
  }
}

function likeCount(video) {
  const relation = video.like_count;
  if (Array.isArray(relation)) return relation.reduce((total, entry) => total + (entry.count || 0), 0);
  return relation && Number.isFinite(relation.count) ? relation.count : 0;
}

function createVideoCard(video, signedUrl, liked, following) {
  const card = document.createElement("article");
  card.className = "video-card";
  card.id = `video-${video.id}`;

  const header = document.createElement("header");
  header.className = "video-card-header";
  const creatorInfo = document.createElement("div");
  creatorInfo.className = "video-card-creator";
  const creator = video.creator || {};
  const avatar = document.createElement("span");
  avatar.className = "creator-avatar";
  avatar.setAttribute("aria-hidden", "true");
  avatar.textContent = (creator.display_name || creator.username || "C").trim().charAt(0).toUpperCase();
  const creatorDetails = document.createElement("div");
  creatorDetails.className = "video-card-creator-details";
  const creatorLink = makeButton("", "creator-link", () => openCreatorProfile(creator));
  setCreatorLabel(creatorLink, `@${creator.username || "creator"}`, creator);
  const title = document.createElement("h2");
  title.className = "video-card-title";
  title.textContent = video.title;
  creatorDetails.append(creatorLink, title);
  creatorInfo.append(avatar, creatorDetails);
  const date = document.createElement("time");
  date.dateTime = video.created_at;
  date.textContent = formatDate(video.created_at);
  header.append(creatorInfo, date);

  const player = document.createElement("video");
  player.controls = true;
  player.playsInline = true;
  player.preload = "metadata";
  player.src = signedUrl;
  player.setAttribute("aria-label", `${video.title} by ${creator.display_name || creator.username || "creator"}`);
  player.addEventListener("play", () => {
    if (state.user && video.creator_id !== state.user.id) {
      state.client.rpc("record_video_view", { _video_id: video.id }).then(({ error }) => {
        if (error) console.error("The video view could not be recorded.", error);
      }).catch((error) => console.error("The video view request failed.", error));
    }
  }, { once: true });

  const actions = document.createElement("div");
  actions.className = "video-card-actions";
  const likeButton = makeButton(`${liked ? "Liked" : "Like"} · ${likeCount(video)}`, `quiet-button${liked ? " is-selected" : ""}`, async () => {
    if (!state.user) {
      toggleAccountPanel(true);
      setStatus($("#auth-status"), "Sign in to like videos.");
      return;
    }
    likeButton.disabled = true;
    try {
      if (liked) {
        const { error } = await state.client.from("likes").delete().eq("video_id", video.id).eq("user_id", state.user.id);
        if (error) throw error;
      } else {
        const { error } = await state.client.from("likes").insert({ video_id: video.id, user_id: state.user.id });
        if (error) throw error;
      }
      await loadFeed(state.feedMode);
    } catch (error) {
      console.error("The video like could not be saved.", error);
      setStatus($("#feed-status"), `Could not update like: ${error.message}`, true);
      likeButton.disabled = false;
    }
  });
  if (video.visibility === "public") actions.append(likeButton);
  else {
    const privateLabel = document.createElement("span");
    privateLabel.className = "video-card-count";
    privateLabel.textContent = "Private to you";
    actions.append(privateLabel);
  }

  if (video.visibility === "public") {
    actions.append(
      makeButton("More like this", "feed-choice-button", () => saveFeedPreference(video, "more")),
      makeButton("Less like this", "feed-choice-button", () => saveFeedPreference(video, "less")),
    );
  }

  if (state.user && video.creator_id !== state.user.id) {
    actions.append(makeButton(following ? "Following" : "Follow", `quiet-button${following ? " is-selected" : ""}`, async (event) => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        if (following) {
          const { error } = await state.client.from("follows").delete().eq("follower_id", state.user.id).eq("following_id", video.creator_id);
          if (error) throw error;
        } else {
          const { error } = await state.client.from("follows").insert({ follower_id: state.user.id, following_id: video.creator_id });
          if (error) throw error;
        }
        await loadFeed(state.feedMode);
      } catch (error) {
        console.error("The creator follow could not be saved.", error);
        setStatus($("#feed-status"), `Could not update follow: ${error.message}`, true);
        button.disabled = false;
      }
    }));
  }

  if (video.visibility === "public") {
    actions.append(makeButton("Download", "quiet-button", (event) => downloadVideo(video, event.currentTarget)));
    actions.append(makeButton("Share", "quiet-button", () => shareVideo(video)));
  }
  if (state.user && video.creator_id !== state.user.id) {
    actions.append(makeButton("Report", "quiet-button", () => submitReport({ videoId: video.id })));
    actions.append(makeButton("Block creator", "quiet-button", () => blockUser(video.creator_id, creator.username)));
  }
  if (video.caption) {
    const caption = document.createElement("p");
    caption.className = "video-card-caption";
    caption.textContent = video.caption;
    card.append(header, player, caption, actions);
  } else {
    card.append(header, player, actions);
  }
  return card;
}

async function downloadVideo(video, button) {
  button.disabled = true;
  setStatus($("#feed-status"), "Preparing your download...");
  try {
    const extensionMatch = video.storage_path.match(/\.(mp4|webm)$/i);
    const extension = extensionMatch ? extensionMatch[1].toLowerCase() : "";
    const safeTitle = video.title
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9_-]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "peak-cut-video";
    const filename = `${safeTitle}${extension ? `.${extension}` : ""}`;
    const { data, error } = await state.client.storage
      .from("videos")
      .createSignedUrl(video.storage_path, 120, { download: filename });
    if (error) throw error;
    if (!data?.signedUrl) throw new Error("The storage service returned no download link.");

    const link = document.createElement("a");
    link.href = data.signedUrl;
    link.download = filename;
    link.rel = "noopener";
    document.body.append(link);
    link.click();
    link.remove();
    setStatus($("#feed-status"), `Download requested: ${filename}.`);
  } catch (error) {
    console.error("The video download could not be prepared.", error);
    setStatus($("#feed-status"), `Could not download this video: ${error.message}`, true);
  } finally {
    button.disabled = false;
  }
}

async function shareVideo(video) {
  const url = new URL(window.location.href);
  url.searchParams.set("video", video.id);
  url.hash = "";
  const shareData = { title: video.title, text: `Watch ${video.title} on Peak Cut Studio`, url: url.href };
  try {
    if (navigator.share) await navigator.share(shareData);
    else if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(url.href);
      setStatus($("#feed-status"), "Video link copied.");
    } else {
      setStatus($("#feed-status"), `Copy this link to share: ${url.href}`);
    }
  } catch (error) {
    if (error.name !== "AbortError") {
      console.error("The video could not be shared.", error);
      setStatus($("#feed-status"), `Could not share this video: ${error.message}`, true);
    }
  }
}

function formatDate(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
}

function updateFeedButtons(mode) {
  const buttons = [
    ["public", $("#feed-public")],
    ["following", $("#feed-following")],
    ["own", $("#feed-own")],
  ];
  buttons.forEach(([key, button]) => {
    const selected = key === mode;
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
}

function addAnalyticsStat(container, label, value) {
  const stat = document.createElement("div");
  stat.className = "analytics-stat";
  const number = document.createElement("strong");
  number.textContent = Number(value || 0).toLocaleString();
  stat.append(number, document.createTextNode(label));
  container.append(stat);
}

function appendViewerList(container, title, viewers) {
  const section = document.createElement("section");
  section.className = "analytics-video-viewers";
  const heading = document.createElement("strong");
  heading.textContent = title;
  section.append(heading);
  if (!viewers.length) {
    const empty = document.createElement("p");
    empty.className = "field-help";
    empty.textContent = "No viewers have opted in to show their names.";
    section.append(empty);
  } else {
    const list = document.createElement("ul");
    viewers.forEach((viewer) => {
      const item = document.createElement("li");
      item.textContent = `@${viewer.username} · ${Number(viewer.views).toLocaleString()} views`;
      list.append(item);
    });
    section.append(list);
  }
  container.append(section);
}

async function loadCreatorAnalytics() {
  if (!state.user || !state.client) return;
  const userId = state.user.id;
  const summary = $("#analytics-summary");
  const viewers = $("#analytics-viewers");
  summary.replaceChildren(makeEmptyState("Loading creator insights..."));
  viewers.replaceChildren();

  try {
    const [analyticsResult, privacyResult] = await Promise.all([
      state.client.rpc("get_creator_analytics", { _creator_id: userId }),
      state.client.from("viewer_privacy_settings").select("reveal_view_history").eq("user_id", userId).maybeSingle(),
    ]);
    if (analyticsResult.error) throw analyticsResult.error;
    if (privacyResult.error) throw privacyResult.error;
    if (state.user?.id !== userId) return;

    const analytics = analyticsResult.data || {};
    summary.replaceChildren();
    addAnalyticsStat(summary, "Followers", analytics.followers);
    addAnalyticsStat(summary, "Profile views", analytics.profile_views);
    addAnalyticsStat(summary, "Video views", analytics.video_views);

    $("#reveal-view-history").checked = Boolean(privacyResult.data?.reveal_view_history);
    viewers.replaceChildren();
    appendViewerList(viewers, "Profile viewers", analytics.profile_viewers || []);
    (analytics.videos || []).forEach((video) => {
      appendViewerList(viewers, `${video.title || "Untitled video"} · ${Number(video.views || 0).toLocaleString()} views`, video.viewers || []);
    });
  } catch (error) {
    if (state.user?.id !== userId) return;
    console.error("Creator insights could not be loaded.", error);
    summary.replaceChildren(makeEmptyState(`Creator insights are unavailable: ${error.message}`));
    viewers.replaceChildren();
  }
}

async function searchCreators(event) {
  event.preventDefault();
  const search = $("#creator-search-input").value.trim().replace(/^@/, "").toLowerCase();
  const results = $("#creator-search-results");
  const status = $("#creator-search-status");
  const requestId = ++state.creatorSearchRequestId;
  results.replaceChildren();

  if (!search) {
    setStatus(status, "Enter a username to search.");
    return;
  }
  if (!/^[a-z0-9_]{1,24}$/.test(search)) {
    setStatus(status, "Use only letters, numbers, and underscores in a username.", true);
    return;
  }
  if (!state.client) {
    setStatus(status, "Creator search is unavailable until Supabase is configured.", true);
    return;
  }

  setStatus(status, "Searching creators...");
  try {
    const pattern = search.replace(/[\\%_]/g, "\\$&");
    const { data: profiles, error } = await state.client.from("profiles")
      .select("id, username, display_name, is_verified")
      .ilike("username", `%${pattern}%`)
      .order("username", { ascending: true })
      .limit(20);
    if (error) throw error;
    if (requestId !== state.creatorSearchRequestId) return;
    if (!profiles.length) {
      setStatus(status, "No creators found for that username.");
      return;
    }

    profiles.forEach((profile) => {
      const card = document.createElement("article");
      card.className = "creator-search-result";
      const name = document.createElement("strong");
      name.textContent = profile.display_name;
      const username = document.createElement("span");
      setCreatorLabel(username, `@${profile.username}`, profile);
      const viewButton = makeButton("View profile", "quiet-button", () => openCreatorProfile(profile));
      card.append(name, username, viewButton);
      results.append(card);
    });
    setStatus(status, `${profiles.length} creator${profiles.length === 1 ? "" : "s"} found.`);
  } catch (error) {
    if (requestId !== state.creatorSearchRequestId) return;
    console.error("Creator search failed.", error);
    setStatus(status, `Could not search creators: ${error.message}`, true);
  }
}

async function openCreatorProfile(summaryProfile) {
  if (!summaryProfile?.id || !state.client) return;
  try {
    const { data: profile, error } = await state.client
      .from("profiles")
      .select("id, username, display_name, bio, is_verified")
      .eq("id", summaryProfile.id)
      .maybeSingle();
    if (error) throw error;
    if (!profile) throw new Error("This creator profile is no longer available.");

    const [followersResult, videosResult, followResult] = await Promise.all([
      state.client.from("follows").select("follower_id", { count: "exact", head: true }).eq("following_id", profile.id),
      state.client.from("videos").select("id", { count: "exact", head: true }).eq("creator_id", profile.id).eq("visibility", "public"),
      state.user && state.user.id !== profile.id
        ? state.client.from("follows").select("follower_id").eq("follower_id", state.user.id).eq("following_id", profile.id).maybeSingle()
        : Promise.resolve({ data: null, error: null }),
    ]);
    if (followersResult.error) throw followersResult.error;
    if (videosResult.error) throw videosResult.error;
    if (followResult.error) throw followResult.error;

    state.activeCreatorProfile = profile;
    $("#creator-profile-name").textContent = profile.display_name;
    setCreatorLabel($("#creator-profile-username"), `@${profile.username}`, profile);
    $("#creator-profile-bio").textContent = profile.bio || "This creator has not added a bio yet.";
    $("#creator-profile-stats").textContent =
      `${Number(followersResult.count || 0).toLocaleString()} followers · ${Number(videosResult.count || 0).toLocaleString()} public videos`;

    const followButton = $("#creator-profile-follow");
    followButton.hidden = !state.user || state.user.id === profile.id;
    followButton.textContent = followResult.data ? "Following" : "Follow";
    $("#creator-profile-message").hidden = state.user?.id === profile.id;

    if (state.user && state.user.id !== profile.id) {
      const { error: viewError } = await state.client.rpc("record_profile_view", { _profile_id: profile.id });
      if (viewError) console.error("The profile view could not be recorded.", viewError);
    }

    const dialog = $("#creator-profile-dialog");
    if (!dialog.open) dialog.showModal();
  } catch (error) {
    console.error("The creator profile could not be opened.", error);
    setStatus($("#feed-status"), `Could not open creator profile: ${error.message}`, true);
  }
}

async function toggleCreatorFollow() {
  const profile = state.activeCreatorProfile;
  const viewer = state.user;
  if (!profile || !viewer || viewer.id === profile.id) return;
  const button = $("#creator-profile-follow");
  button.disabled = true;
  try {
    const { data: existing, error: findError } = await state.client
      .from("follows")
      .select("follower_id")
      .eq("follower_id", viewer.id)
      .eq("following_id", profile.id)
      .maybeSingle();
    if (findError) throw findError;
    const result = existing
      ? await state.client.from("follows").delete().eq("follower_id", viewer.id).eq("following_id", profile.id)
      : await state.client.from("follows").insert({ follower_id: viewer.id, following_id: profile.id });
    if (result.error) throw result.error;
    await Promise.all([openCreatorProfile(profile), loadFeed(state.feedMode)]);
  } catch (error) {
    console.error("The creator follow could not be updated.", error);
    setStatus($("#feed-status"), `Could not update follow: ${error.message}`, true);
  } finally {
    button.disabled = false;
  }
}

async function saveViewerPrivacySetting(event) {
  if (!state.user || !state.client) return;
  const checkbox = event.currentTarget;
  const userId = state.user.id;
  checkbox.disabled = true;
  try {
    const { error } = await state.client.from("viewer_privacy_settings").upsert({
      user_id: userId,
      reveal_view_history: checkbox.checked,
      updated_at: new Date().toISOString(),
    }, { onConflict: "user_id" });
    if (error) throw error;
  } catch (error) {
    console.error("The viewer privacy setting could not be saved.", error);
    checkbox.checked = !checkbox.checked;
    setStatus($("#auth-status"), `Could not update viewer privacy: ${error.message}`, true);
  } finally {
    checkbox.disabled = false;
  }
}

async function closeStaleHostRooms(userId) {
  const staleBefore = new Date(Date.now() - 75_000).toISOString();
  const { data: staleRooms, error } = await state.client.from("live_rooms")
    .update({ status: "ended", ended_at: new Date().toISOString() })
    .eq("host_id", userId)
    .eq("status", "live")
    .lt("last_heartbeat_at", staleBefore)
    .select("id");
  if (error) throw error;
  const roomIds = (staleRooms || []).map((room) => room.id);
  if (!roomIds.length) return;
  const [viewersResult, signalsResult] = await Promise.all([
    state.client.from("live_viewers").delete().in("room_id", roomIds),
    state.client.from("live_signals").delete().in("room_id", roomIds),
  ]);
  if (viewersResult.error) throw viewersResult.error;
  if (signalsResult.error) throw signalsResult.error;
}

function toggleLiveDiscovery() {
  const panel = $("#live-discovery-panel");
  const open = panel.hidden;
  panel.hidden = !open;
  $("#live-launch-button").setAttribute("aria-expanded", String(open));
  if (open) {
    selectLiveMode(null);
    setStatus($("#live-status"), "");
    window.requestAnimationFrame(() => $("#live-watch-option").focus());
  } else {
    selectLiveMode(null);
  }
}

function selectLiveMode(mode) {
  const watching = mode === "watch";
  const hosting = mode === "host";
  $("#live-watch-panel").hidden = !watching;
  $("#live-host-setup").hidden = !hosting;
  $("#live-privacy-option").hidden = !watching && !hosting;
  $("#live-watch-option").setAttribute("aria-pressed", String(watching));
  $("#live-host-option").setAttribute("aria-pressed", String(hosting));

  if (watching) {
    void loadLiveRooms();
    window.requestAnimationFrame(() => $("#live-search-input").focus());
  }
}

function filterLiveRooms() {
  const query = $("#live-search-input").value.trim().toLocaleLowerCase();
  const cards = [...$("#live-room-list").querySelectorAll(".live-room-card")];
  let visibleCount = 0;
  cards.forEach((card) => {
    const matches = !query || card.dataset.search.includes(query);
    card.hidden = !matches;
    if (matches) visibleCount += 1;
  });
  const noMatches = query && cards.length > 0 && visibleCount === 0;
  setStatus($("#live-search-status"), noMatches ? `No live streams match “${query}”.` : "");
}

async function loadLiveRooms() {
  const list = $("#live-room-list");
  setStatus($("#live-search-status"), "");
  if (!state.client) {
    list.replaceChildren(makeEmptyState("Connect the community backend to see live rooms."));
    return;
  }
  const requestId = ++liveState.roomRequestId;
  try {
    const { data: rooms, error } = await state.client
      .from("live_rooms")
      .select("id, host_id, title, started_at, last_heartbeat_at")
      .eq("status", "live")
      .order("started_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    if (requestId !== liveState.roomRequestId) return;
    const hostIds = [...new Set(rooms.map((room) => room.host_id))];
    const { data: profiles, error: profilesError } = hostIds.length
      ? await state.client.from("profiles").select("id, username, display_name, is_verified").in("id", hostIds)
      : { data: [], error: null };
    if (profilesError) throw profilesError;
    if (requestId !== liveState.roomRequestId) return;

    const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
    list.replaceChildren();
    const visibleRooms = rooms.filter((room) =>
      new Date(room.last_heartbeat_at).getTime() > Date.now() - 75_000);
    if (!visibleRooms.length) {
      list.append(makeEmptyState("No one is live right now. Start a broadcast and invite your community."));
      return;
    }

    visibleRooms.forEach((room) => {
      const card = document.createElement("article");
      card.className = "live-room-card";
      card.dataset.search = `${room.title || ""} ${profile?.username || ""} ${profile?.display_name || ""}`.toLocaleLowerCase();
      const title = document.createElement("strong");
      title.textContent = room.title;
      const profile = profileMap.get(room.host_id);
      const host = document.createElement("span");
      setCreatorLabel(host, profile ? `@${profile.username}` : "Creator", profile);
      const button = makeButton(room.host_id === state.user?.id ? "Your live room" : "Watch live", "quiet-button", () => {
        if (room.host_id === state.user?.id) {
          setStatus($("#live-status"), "Your broadcast is already live above.");
          return;
        }
        joinLiveRoom(room, profile);
      });
      button.disabled = room.host_id === state.user?.id || Boolean(liveState.viewer || liveState.hostRoom);
      card.append(title, host, button);
      list.append(card);
    });
    filterLiveRooms();
  } catch (error) {
    if (requestId !== liveState.roomRequestId) return;
    console.error("Live rooms could not be loaded.", error);
    list.replaceChildren(makeEmptyState(`Live rooms are unavailable: ${error.message}`));
  }
}

function createLivePeerConnection() {
  if (!("RTCPeerConnection" in window)) {
    throw new Error("This browser does not support WebRTC live video.");
  }
  return new RTCPeerConnection({
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
  });
}

function requireLiveConsent() {
  if ($("#live-privacy-consent").checked) return true;
  setStatus($("#live-status"), "Review and accept the network privacy notice before going live or joining.");
  return false;
}

async function sendLiveSignal(roomId, recipientId, kind, payload = {}) {
  if (!state.user || !state.client) throw new Error("Sign in to use live video.");
  const { error } = await state.client.from("live_signals").insert({
    room_id: roomId,
    sender_id: state.user.id,
    recipient_id: recipientId,
    kind,
    payload,
  });
  if (error) throw error;
}

async function removeLiveSignal(signalId) {
  const { error } = await state.client.from("live_signals").delete().eq("id", signalId);
  if (error) console.error("A processed live signal could not be removed.", error);
}

async function flushIceCandidates(peer, key, pendingMap) {
  const pending = pendingMap.get(key) || [];
  pendingMap.delete(key);
  for (const candidate of pending) await peer.addIceCandidate(candidate);
}

function subscribeToLiveSignals(roomId, onSignal, onStatus) {
  const channel = state.client
    .channel(`live-signals-${roomId}-${state.user.id}-${crypto.randomUUID()}`)
    .on("postgres_changes", {
      event: "INSERT",
      schema: "public",
      table: "live_signals",
      filter: `room_id=eq.${roomId}`,
    }, (payload) => {
      if (payload.new.recipient_id === state.user?.id) void onSignal(payload.new);
    });
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      state.client.removeChannel(channel);
      reject(new Error("Could not establish the live signaling connection."));
    }, 12_000);
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        window.clearTimeout(timeout);
        onStatus?.(status);
        resolve(channel);
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        window.clearTimeout(timeout);
        state.client.removeChannel(channel);
        const error = new Error(`Live signaling subscription failed (${status}).`);
        onStatus?.(status);
        reject(error);
      }
    });
  });
}

async function processHostLiveSignal(signal) {
  const room = liveState.hostRoom;
  if (!room || signal.recipient_id !== state.user?.id || signal.room_id !== room.id || liveState.processedSignals.has(signal.id)) return;
  liveState.processedSignals.add(signal.id);
  try {
    if (signal.kind === "leave") {
      const peer = liveState.hostPeers.get(signal.sender_id);
      if (peer) peer.close();
      liveState.hostPeers.delete(signal.sender_id);
      liveState.pendingHostIce.delete(signal.sender_id);
      await state.client.from("live_viewers").delete().eq("room_id", room.id).eq("viewer_id", signal.sender_id);
    } else if (signal.kind === "offer") {
      const priorPeer = liveState.hostPeers.get(signal.sender_id);
      if (priorPeer) priorPeer.close();
      const peer = createLivePeerConnection();
      liveState.hostPeers.set(signal.sender_id, peer);
      liveState.hostStream.getTracks().forEach((track) => peer.addTrack(track, liveState.hostStream));
      peer.onicecandidate = (event) => {
        if (event.candidate && liveState.hostRoom?.id === room.id) {
          sendLiveSignal(room.id, signal.sender_id, "ice", event.candidate.toJSON())
            .catch((error) => setStatus($("#live-status"), `Live connection issue: ${error.message}`, true));
        }
      };
      await peer.setRemoteDescription(signal.payload);
      await flushIceCandidates(peer, signal.sender_id, liveState.pendingHostIce);
      const answer = await peer.createAnswer();
      await peer.setLocalDescription(answer);
      await sendLiveSignal(room.id, signal.sender_id, "answer", peer.localDescription.toJSON());
    } else if (signal.kind === "ice") {
      const peer = liveState.hostPeers.get(signal.sender_id);
      if (peer?.remoteDescription) {
        await peer.addIceCandidate(signal.payload);
      } else {
        const pending = liveState.pendingHostIce.get(signal.sender_id) || [];
        pending.push(signal.payload);
        liveState.pendingHostIce.set(signal.sender_id, pending);
      }
    }
  } catch (error) {
    console.error("A live signal could not be processed.", error);
    setStatus($("#live-status"), `Could not connect a live viewer: ${error.message}`, true);
  } finally {
    await removeLiveSignal(signal.id);
  }
}

async function processViewerLiveSignal(signal) {
  const viewer = liveState.viewer;
  if (!viewer || signal.recipient_id !== state.user?.id || signal.room_id !== viewer.room.id || liveState.processedSignals.has(signal.id)) return;
  liveState.processedSignals.add(signal.id);
  try {
    if (signal.kind === "leave") {
      setStatus($("#live-status"), "The host ended the stream.");
      await stopLiveSession(false);
    } else if (signal.kind === "answer") {
      await viewer.peer.setRemoteDescription(signal.payload);
      await flushIceCandidates(viewer.peer, viewer.room.id, viewer.pendingIce);
    } else if (signal.kind === "ice") {
      if (viewer.peer.remoteDescription) {
        await viewer.peer.addIceCandidate(signal.payload);
      } else {
        viewer.pendingIce.push(signal.payload);
      }
    }
  } catch (error) {
    console.error("A live signal could not be processed.", error);
    setStatus($("#live-status"), `Could not connect to this stream: ${error.message}`, true);
  } finally {
    if (signal.kind !== "leave") await removeLiveSignal(signal.id);
  }
}

async function loadPendingHostSignals() {
  const room = liveState.hostRoom;
  if (!room || !state.user) return;
  const { data, error } = await state.client.from("live_signals")
    .select("id, room_id, sender_id, recipient_id, kind, payload")
    .eq("room_id", room.id)
    .eq("recipient_id", state.user.id)
    .order("created_at", { ascending: true })
    .limit(100);
  if (error) {
    setStatus($("#live-status"), `Could not check for waiting viewers: ${error.message}`, true);
    return;
  }
  for (const signal of data) await processHostLiveSignal(signal);
}

async function loadPendingViewerSignals() {
  const viewer = liveState.viewer;
  if (!viewer) return;
  const { data, error } = await state.client.from("live_signals")
    .select("id, room_id, sender_id, recipient_id, kind, payload")
    .eq("room_id", viewer.room.id)
    .eq("recipient_id", state.user.id)
    .order("created_at", { ascending: true })
    .limit(100);
  if (error) {
    setStatus($("#live-status"), `Could not receive the live stream response: ${error.message}`, true);
    return;
  }
  for (const signal of data) await processViewerLiveSignal(signal);
}

async function startLiveBroadcast(event) {
  event.preventDefault();
  if (!state.user || !state.profile) {
    toggleAccountPanel(true);
    setStatus($("#auth-status"), "Sign in to start a live broadcast.");
    return;
  }
  if (!requireLiveConsent()) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus($("#live-status"), "Camera and microphone access are not supported by this browser.", true);
    return;
  }
  if (liveState.hostRoom || liveState.viewer) {
    setStatus($("#live-status"), "Leave your current live session before starting another.", true);
    return;
  }

  const button = $("#start-live-button");
  const userId = state.user.id;
  button.disabled = true;
  setStatus($("#live-status"), "Requesting camera and microphone access...");
  let stream = null;
  try {
    const title = $("#live-title").value.trim();
    if (!title) throw new Error("Enter a title for your live stream.");
    await closeStaleHostRooms(state.user.id);
    stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: { facingMode: "user" } });
    if (state.user?.id !== userId) throw new Error("Your account changed before the broadcast could start.");
    const { data: room, error } = await state.client.from("live_rooms").insert({
      host_id: userId,
      title,
      status: "live",
    }).select("id, host_id, title, started_at, last_heartbeat_at").single();
    if (error) throw error;

    liveState.hostRoom = room;
    liveState.hostStream = stream;
    liveState.hostPeers = new Map();
    liveState.pendingHostIce = new Map();
    liveState.processedSignals.clear();
    $("#host-live-preview").srcObject = stream;
    $("#host-live-title").textContent = room.title;
    $("#live-stage").hidden = false;
    $("#live-host-panel").hidden = false;
    $("#live-viewer-panel").hidden = true;
    $("#live-start-form").hidden = true;
    setStatus($("#live-status"), "You are live. Keep this page open while broadcasting.");

    liveState.hostChannel = await subscribeToLiveSignals(room.id, processHostLiveSignal, (status) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        setStatus($("#live-status"), "Live signaling is unavailable. Check that the migration and Supabase Realtime are enabled.", true);
      }
    });
    await loadPendingHostSignals();
    liveState.heartbeatTimer = window.setInterval(async () => {
      if (!liveState.hostRoom || !state.user) return;
      const { data: heartbeat, error: heartbeatError } = await state.client.from("live_rooms")
        .update({ last_heartbeat_at: new Date().toISOString() })
        .eq("id", room.id)
        .eq("host_id", state.user.id)
        .eq("status", "live")
        .select("id")
        .maybeSingle();
      if (heartbeatError || !heartbeat) {
        const error = heartbeatError || new Error("The live room is no longer active.");
        console.error("The live broadcast heartbeat failed.", error);
        setStatus($("#live-status"), `Live connection lost: ${error.message}`, true);
        await stopLiveSession(true);
      }
    }, 25_000);
    $("#live-title").value = "";
    await loadLiveRooms();
  } catch (error) {
    if (stream) stream.getTracks().forEach((track) => track.stop());
    console.error("The live broadcast could not be started.", error);
    setStatus($("#live-status"), `Could not start live video: ${error.message}`, true);
    await stopLiveSession(Boolean(liveState.hostRoom));
  } finally {
    button.disabled = false;
  }
}

async function joinLiveRoom(roomSummary, hostSummary) {
  if (!state.user || !state.profile) {
    toggleAccountPanel(true);
    setStatus($("#auth-status"), "Sign in to watch live broadcasts.");
    return;
  }
  if (!requireLiveConsent()) return;
  if (liveState.hostRoom || liveState.viewer) {
    setStatus($("#live-status"), "Leave your current live session before joining another.", true);
    return;
  }

  try {
    const { data: room, error: roomError } = await state.client.from("live_rooms")
      .select("id, host_id, title, status")
      .eq("id", roomSummary.id)
      .eq("status", "live")
      .maybeSingle();
    if (roomError) throw roomError;
    if (!room) throw new Error("This live room has ended or is no longer available.");
    let profile = hostSummary;
    if (!profile) {
      const { data, error } = await state.client.from("profiles")
        .select("id, username, display_name, is_verified")
        .eq("id", room.host_id)
        .maybeSingle();
      if (error) throw error;
      profile = data;
    }
    if (!profile) throw new Error("The live creator profile is unavailable.");

    const peer = createLivePeerConnection();
    const { error: joinError } = await state.client.from("live_viewers").upsert({
      room_id: room.id,
      viewer_id: state.user.id,
      last_heartbeat_at: new Date().toISOString(),
    }, { onConflict: "room_id,viewer_id" });
    if (joinError) {
      peer.close();
      throw joinError;
    }
    const { error: staleSignalsError } = await state.client.from("live_signals").delete()
      .eq("room_id", room.id)
      .eq("recipient_id", state.user.id);
    if (staleSignalsError) {
      peer.close();
      await state.client.from("live_viewers").delete().eq("room_id", room.id).eq("viewer_id", state.user.id);
      throw staleSignalsError;
    }
    const viewer = { room, profile, peer, channel: null, pendingIce: [] };
    liveState.viewer = viewer;
    liveState.processedSignals.clear();
    peer.ontrack = (event) => {
      if (liveState.viewer?.room.id !== room.id) return;
      $("#viewer-live-video").srcObject = event.streams[0] || new MediaStream([event.track]);
      $("#viewer-live-video").play().catch(() => {
        setStatus($("#live-status"), "Tap the video to start playback.");
      });
    };
    peer.onicecandidate = (event) => {
      if (event.candidate && liveState.viewer?.room.id === room.id) {
        sendLiveSignal(room.id, room.host_id, "ice", event.candidate.toJSON())
          .catch((error) => setStatus($("#live-status"), `Live connection issue: ${error.message}`, true));
      }
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === "failed" || peer.connectionState === "disconnected") {
        setStatus($("#live-status"), "The live connection was interrupted. Try leaving and joining again.", true);
      }
    };
    $("#viewer-live-title").textContent = room.title;
    setCreatorLabel($("#viewer-live-creator"), `@${profile.username}`, profile);
    $("#live-stage").hidden = false;
    $("#live-host-panel").hidden = true;
    $("#live-viewer-panel").hidden = false;
    $("#live-status").textContent = "Connecting to live video...";

    viewer.channel = await subscribeToLiveSignals(room.id, processViewerLiveSignal, (status) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        setStatus($("#live-status"), "Live signaling is unavailable. Check that the migration and Supabase Realtime are enabled.", true);
      }
    });
    await loadPendingViewerSignals();
    if (liveState.viewer !== viewer) return;
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    await sendLiveSignal(room.id, room.host_id, "offer", peer.localDescription.toJSON());
    setStatus($("#live-status"), "Waiting for the creator's video...");
  } catch (error) {
    console.error("The live room could not be joined.", error);
    setStatus($("#live-status"), `Could not join live video: ${error.message}`, true);
    await stopLiveSession(false);
  }
}

async function stopLiveSession(endHostRoom) {
  const hostRoom = liveState.hostRoom;
  const viewer = liveState.viewer;
  const channels = [liveState.hostChannel, viewer?.channel].filter(Boolean);
  if (liveState.heartbeatTimer) window.clearInterval(liveState.heartbeatTimer);
  liveState.heartbeatTimer = null;
  liveState.hostChannel = null;
  liveState.hostRoom = null;
  liveState.viewer = null;

  if (viewer) {
    try {
      await sendLiveSignal(viewer.room.id, viewer.room.host_id, "leave");
    } catch (error) {
      console.warn("The viewer leave signal could not be sent.", error);
    }
    try {
      const { error } = await state.client.from("live_viewers").delete()
        .eq("room_id", viewer.room.id).eq("viewer_id", state.user?.id);
      if (error) console.error("The live viewer session could not be removed.", error);
    } catch (error) {
      console.error("The live viewer session could not be removed.", error);
    }
    viewer.peer.close();
  }

  liveState.hostPeers.forEach((peer) => peer.close());
  liveState.hostPeers.clear();
  liveState.pendingHostIce.clear();
  if (liveState.hostStream) liveState.hostStream.getTracks().forEach((track) => track.stop());
  liveState.hostStream = null;
  $("#host-live-preview").srcObject = null;
  $("#viewer-live-video").srcObject = null;
  $("#live-stage").hidden = true;
  $("#live-host-panel").hidden = true;
  $("#live-viewer-panel").hidden = true;
  $("#live-start-form").hidden = !state.user;

  if (hostRoom && endHostRoom && state.client && state.user) {
    try {
      const { error } = await state.client.from("live_rooms").update({
        status: "ended",
        ended_at: new Date().toISOString(),
      }).eq("id", hostRoom.id).eq("host_id", state.user.id).eq("status", "live");
      if (error) throw error;
      const [viewerResult, signalResult] = await Promise.all([
        state.client.from("live_viewers").delete().eq("room_id", hostRoom.id),
        state.client.from("live_signals").delete().eq("room_id", hostRoom.id),
      ]);
      if (viewerResult.error) throw viewerResult.error;
      if (signalResult.error) throw signalResult.error;
    } catch (error) {
      console.error("The live room could not be ended cleanly.", error);
      setStatus($("#live-status"), `The broadcast stopped, but its room could not be closed: ${error.message}`, true);
    }
  }
  await Promise.all(channels.map(async (channel) => {
    try {
      const result = await state.client.removeChannel(channel);
      if (result !== "ok") console.warn("The live signaling subscription closed with status:", result);
    } catch (error) {
      console.error("A live signaling subscription could not be closed.", error);
    }
  }));
  liveState.processedSignals.clear();
  await loadLiveRooms();
}

async function loadConversations() {
  const list = $("#conversation-list");
  list.replaceChildren();
  const requestId = ++state.conversationLoadId;
  const userId = state.user?.id || null;
  if (!state.client) {
    list.append(makeEmptyState("Connect Supabase to enable messages."));
    return;
  }
  if (!state.user) {
    list.append(makeEmptyState("Sign in to view conversations."));
    return;
  }

  try {
    const { data: conversations, error } = await state.client
      .from("message_conversations")
      .select("id, user_one, user_two, initiator_id, status, created_at")
      .order("created_at", { ascending: false })
      .limit(100);
    if (error) throw error;
    if (requestId !== state.conversationLoadId || userId !== state.user?.id) return;
    if (!conversations.length) {
      list.append(makeEmptyState("No conversations yet."));
      return;
    }

    const otherIds = [...new Set(conversations.map((conversation) =>
      conversation.user_one === state.user.id ? conversation.user_two : conversation.user_one))];
    const conversationIds = conversations.map((conversation) => conversation.id);
    const [profilesResult, messagesResult] = await Promise.all([
      state.client.from("profiles").select("id, username, display_name, is_verified").in("id", otherIds),
      state.client.from("messages").select("conversation_id, body, created_at").in("conversation_id", conversationIds).order("created_at", { ascending: false }),
    ]);
    if (profilesResult.error) throw profilesResult.error;
    if (messagesResult.error) throw messagesResult.error;
    if (requestId !== state.conversationLoadId || userId !== state.user?.id) return;
    const profiles = new Map(profilesResult.data.map((profile) => [profile.id, profile]));
    const latestMessages = new Map();
    messagesResult.data.forEach((message) => {
      if (!latestMessages.has(message.conversation_id)) latestMessages.set(message.conversation_id, message);
    });

    conversations.forEach((conversation) => {
      const otherId = conversation.user_one === state.user.id ? conversation.user_two : conversation.user_one;
      const profile = profiles.get(otherId);
      const latest = latestMessages.get(conversation.id);
      const button = makeButton("", `conversation-item${state.activeConversation?.id === conversation.id ? " is-active" : ""}`, () => openConversation(conversation, profile));
      const name = document.createElement("strong");
      setCreatorLabel(name, profile ? `${profile.display_name} · @${profile.username}` : "Creator", profile);
      const detail = document.createElement("span");
      detail.textContent = conversation.status === "pending"
        ? (conversation.initiator_id === state.user.id ? "Request sent" : "Request awaiting your response")
        : (latest ? latest.body : "No messages yet");
      button.replaceChildren(name, detail);
      list.append(button);
    });
  } catch (error) {
    if (requestId !== state.conversationLoadId || userId !== state.user?.id) return;
    console.error("Conversations could not be loaded.", error);
    setStatus($("#message-status"), `Could not load conversations: ${error.message}`, true);
  }
}

async function loadBlockedUsers() {
  const list = $("#blocked-list");
  list.replaceChildren();
  const requestId = ++state.blockedLoadId;
  const userId = state.user?.id || null;
  if (!state.client) {
    list.append(makeEmptyState("Connect Supabase to manage blocked creators."));
    return;
  }
  if (!state.user) {
    list.append(makeEmptyState("Sign in to manage blocked creators."));
    return;
  }
  try {
    const { data: blocks, error } = await state.client
      .from("user_blocks")
      .select("blocked_id")
      .eq("blocker_id", state.user.id);
    if (error) throw error;
    if (requestId !== state.blockedLoadId || userId !== state.user?.id) return;
    if (!blocks.length) {
      list.append(makeEmptyState("You have not blocked any creators."));
      return;
    }
    const blockedIds = blocks.map((block) => block.blocked_id);
    const { data: profiles, error: profileError } = await state.client
      .from("profiles")
      .select("id, username, display_name, is_verified")
      .in("id", blockedIds);
    if (profileError) throw profileError;
    if (requestId !== state.blockedLoadId || userId !== state.user?.id) return;
    const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
    blocks.forEach(({ blocked_id: blockedId }) => {
      const profile = profileMap.get(blockedId);
      const row = document.createElement("div");
      row.className = "blocked-item";
      const name = document.createElement("span");
      setCreatorLabel(name, profile ? `@${profile.username}` : "Creator", profile);
      row.append(name, makeButton("Unblock", "quiet-button", () => unblockUser(blockedId, profile?.username)));
      list.append(row);
    });
  } catch (error) {
    if (requestId !== state.blockedLoadId || userId !== state.user?.id) return;
    console.error("Blocked creators could not be loaded.", error);
    list.append(makeEmptyState(`Could not load blocked creators: ${error.message}`));
  }
}

async function unblockUser(userId, username = "creator") {
  if (!state.user) return;
  if (!window.confirm(`Unblock @${username}? Their public videos will be visible again, and they may request to message you.`)) return;
  try {
    const { error } = await state.client
      .from("user_blocks")
      .delete()
      .eq("blocker_id", state.user.id)
      .eq("blocked_id", userId);
    if (error) throw error;
    setStatus($("#message-status"), `@${username} has been unblocked.`);
    await Promise.all([loadBlockedUsers(), loadFeed(state.feedMode)]);
  } catch (error) {
    console.error("The creator could not be unblocked.", error);
    setStatus($("#message-status"), `Could not unblock creator: ${error.message}`, true);
  }
}

async function openConversation(conversation, profile) {
  if (!state.user) return;
  state.activeConversation = conversation;
  state.activeProfile = profile;
  const isPending = conversation.status === "pending";
  const isRecipient = conversation.initiator_id !== state.user.id;
  $("#conversation-placeholder").hidden = true;
  $("#active-conversation").hidden = false;
  setCreatorLabel($("#conversation-title"), profile
    ? `${profile.display_name} · @${profile.username}${isPending ? " · Message request" : ""}`
    : `Conversation${isPending ? " · Message request" : ""}`, profile);
  $("#accept-request").hidden = !(isPending && isRecipient);
  $("#send-message-form").hidden = isPending;
  $("#block-user").hidden = !profile;
  $("#report-user").hidden = !profile;
  await loadConversationMessages();
  await loadConversations();
  await closeActiveChannel();
  state.activeChannel = state.client
    .channel(`messages-${conversation.id}`)
    .on("postgres_changes", {
      event: "INSERT",
      schema: "public",
      table: "messages",
      filter: `conversation_id=eq.${conversation.id}`,
    }, () => loadConversationMessages())
    .subscribe((status) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        setStatus($("#message-status"), "Live message updates are unavailable. Reload the conversation to check for new messages.", true);
      }
    });
}

async function loadConversationMessages() {
  if (!state.activeConversation || !state.user) return;
  const requestId = ++state.messageLoadId;
  const conversationId = state.activeConversation.id;
  const userId = state.user.id;
  const { data: messages, error } = await state.client
    .from("messages")
    .select("id, sender_id, body, created_at")
    .eq("conversation_id", state.activeConversation.id)
    .order("created_at", { ascending: true })
    .limit(200);
  if (requestId !== state.messageLoadId || conversationId !== state.activeConversation?.id || userId !== state.user?.id) return;
  if (error) {
    console.error("Messages could not be loaded.", error);
    setStatus($("#message-status"), `Could not load messages: ${error.message}`, true);
    return;
  }
  const list = $("#message-list");
  list.replaceChildren();
  messages.forEach((message) => {
    const bubble = document.createElement("div");
    bubble.className = `message-bubble${message.sender_id === state.user.id ? " is-mine" : ""}`;
    const body = document.createElement("span");
    body.textContent = message.body;
    const time = document.createElement("time");
    time.dateTime = message.created_at;
    time.textContent = new Intl.DateTimeFormat(undefined, { dateStyle: "short", timeStyle: "short" }).format(new Date(message.created_at));
    bubble.append(body, time);
    list.append(bubble);
  });
  list.scrollTop = list.scrollHeight;
}

async function sendMessage(conversationId, body) {
  const { error } = await state.client.from("messages").insert({
    conversation_id: conversationId,
    sender_id: state.user.id,
    body: body.trim(),
  });
  if (error) throw error;
}

async function startMessageRequest(event) {
  event.preventDefault();
  if (!state.user || !state.profile) {
    setStatus($("#message-status"), "Sign in and finish account setup before messaging.", true);
    return;
  }
  const form = event.currentTarget;
  const username = $("#recipient-username").value.trim().toLowerCase();
  const body = $("#request-message").value.trim();
  if (!username || !body) return;
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  setStatus($("#message-status"), "Sending message request...");
  try {
    const { data: recipient, error: profileError } = await state.client
      .from("profiles")
      .select("id, username, display_name, is_verified")
      .eq("username", username)
      .maybeSingle();
    if (profileError) throw profileError;
    if (!recipient) throw new Error("No creator has that username.");
    if (recipient.id === state.user.id) throw new Error("You cannot send a message to yourself.");

    const [userOne, userTwo] = [state.user.id, recipient.id].sort();
    const { data: existing, error: existingError } = await state.client
      .from("message_conversations")
      .select("id, user_one, user_two, initiator_id, status, created_at")
      .eq("user_one", userOne)
      .eq("user_two", userTwo)
      .maybeSingle();
    if (existingError) throw existingError;

    let conversation = existing;
    if (!conversation) {
      const { data, error } = await state.client
        .from("message_conversations")
        .insert({
          user_one: userOne,
          user_two: userTwo,
          initiator_id: state.user.id,
          status: "pending",
        })
        .select("id, user_one, user_two, initiator_id, status, created_at")
        .single();
      if (error) throw error;
      conversation = data;
      await sendMessage(conversation.id, body);
    } else if (conversation.status === "accepted") {
      await sendMessage(conversation.id, body);
    } else if (conversation.initiator_id === state.user.id) {
      const { data: priorMessage, error } = await state.client
        .from("messages")
        .select("id")
        .eq("conversation_id", conversation.id)
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      if (!priorMessage) await sendMessage(conversation.id, body);
      else setStatus($("#message-status"), "Your request is already waiting for a response.");
    } else {
      setStatus($("#message-status"), "This creator already sent you a request. Open it and choose Accept before replying.");
    }

    form.reset();
    await loadConversations();
    await openConversation(conversation, recipient);
    if (conversation.status === "accepted") setStatus($("#message-status"), "Message sent.");
    else if (conversation.initiator_id === state.user.id) setStatus($("#message-status"), "Message request sent.");
  } catch (error) {
    console.error("The message request could not be sent.", error);
    setStatus($("#message-status"), `Could not send request: ${error.message}`, true);
  } finally {
    submit.disabled = false;
  }
}

async function acceptRequest() {
  const conversation = state.activeConversation;
  if (!conversation) return;
  $("#accept-request").disabled = true;
  try {
    const { data, error } = await state.client
      .from("message_conversations")
      .update({ status: "accepted" })
      .eq("id", conversation.id)
      .select("id, user_one, user_two, initiator_id, status, created_at")
      .single();
    if (error) throw error;
    setStatus($("#message-status"), "Request accepted. You can now reply.");
    await openConversation(data, state.activeProfile);
  } catch (error) {
    console.error("The message request could not be accepted.", error);
    setStatus($("#message-status"), `Could not accept request: ${error.message}`, true);
  } finally {
    $("#accept-request").disabled = false;
  }
}

async function blockUser(userId, username = "this creator") {
  if (!state.user || !userId) return;
  if (!window.confirm(`Block ${username}? Their public videos and messages will be hidden from you, and they will not be able to message you.`)) return;
  try {
    const { data: existing, error: findError } = await state.client
      .from("user_blocks")
      .select("blocker_id")
      .eq("blocker_id", state.user.id)
      .eq("blocked_id", userId)
      .maybeSingle();
    if (findError) throw findError;
    if (!existing) {
      const { error } = await state.client.from("user_blocks").insert({ blocker_id: state.user.id, blocked_id: userId });
      if (error) throw error;
    }
    setStatus($("#message-status"), `@${username} is blocked.`);
    setStatus($("#backend-status"), `@${username} is blocked. Their public videos and messages are hidden.`);
    await closeActiveChannel();
    state.activeConversation = null;
    $("#active-conversation").hidden = true;
    $("#conversation-placeholder").hidden = false;
    $("#message-list").replaceChildren();
    await Promise.all([loadFeed(state.feedMode), loadConversations(), loadBlockedUsers()]);
  } catch (error) {
    console.error("The creator could not be blocked.", error);
    setStatus($("#message-status"), `Could not block creator: ${error.message}`, true);
  }
}

async function submitReport({ targetUserId = null, videoId = null }) {
  const statusElement = videoId ? $("#feed-status") : $("#message-status");
  if (!state.user) {
    toggleAccountPanel(true);
    setStatus($("#auth-status"), "Sign in to report content.");
    return;
  }
  const reason = window.prompt("Briefly describe why this content should be reviewed (500 characters maximum):");
  if (reason === null) return;
  const normalizedReason = reason.trim();
  if (!normalizedReason || normalizedReason.length > 500) {
    setStatus(statusElement, "Enter a report reason between 1 and 500 characters.", true);
    return;
  }
  try {
    const { error } = await state.client.from("content_reports").insert({
      reporter_id: state.user.id,
      target_user_id: targetUserId,
      video_id: videoId,
      reason: normalizedReason,
    });
    if (error) throw error;
    setStatus(statusElement, "Report submitted. Thank you for helping keep the community safe.");
  } catch (error) {
    console.error("The report could not be submitted.", error);
    setStatus(statusElement, `Could not submit report: ${error.message}`, true);
  }
}

function bindEvents() {
  navButtons.studio.addEventListener("click", () => setView("studio"));
  navButtons.discover.addEventListener("click", () => {
    setView("discover");
    loadFeed(state.feedMode);
    loadLiveRooms();
  });
  navButtons.messages.addEventListener("click", () => {
    setView("messages");
    loadConversations();
  });

  $("#account-button").addEventListener("click", () => toggleAccountPanel());
  $("#live-launch-button").addEventListener("click", toggleLiveDiscovery);
  $("#live-watch-option").addEventListener("click", () => selectLiveMode("watch"));
  $("#live-host-option").addEventListener("click", () => selectLiveMode("host"));
  $("#live-search-input").addEventListener("input", filterLiveRooms);
  $("#creator-search-submit").addEventListener("click", searchCreators);
  $("#creator-search-input").addEventListener("keydown", (event) => {
    if (event.key === "Enter") searchCreators(event);
  });
  $("#creator-profile-follow").addEventListener("click", toggleCreatorFollow);
  $("#reset-feed-preferences").addEventListener("click", resetFeedPreferences);
  $("#creator-profile-message").addEventListener("click", () => {
    const profile = state.activeCreatorProfile;
    if (!profile) return;
    if (!state.user) {
      $("#creator-profile-dialog").close();
      toggleAccountPanel(true);
      setStatus($("#auth-status"), "Sign in to message this creator.");
      return;
    }
    $("#recipient-username").value = profile.username;
    $("#creator-profile-dialog").close();
    setView("messages");
    $("#recipient-username").focus();
  });
  $("#reveal-view-history").addEventListener("change", saveViewerPrivacySetting);
  $("#live-start-form").addEventListener("submit", startLiveBroadcast);
  $("#end-live-button").addEventListener("click", () => stopLiveSession(true));
  $("#leave-live-button").addEventListener("click", () => stopLiveSession(false));
  $("#show-sign-in").addEventListener("click", () => showAuthMode("sign-in"));
  $("#show-sign-up").addEventListener("click", () => showAuthMode("sign-up"));
  $("#feed-public").addEventListener("click", () => {
    updateFeedButtons("public");
    loadFeed("public");
  });
  $("#feed-following").addEventListener("click", () => {
    updateFeedButtons("following");
    loadFeed("following");
  });
  $("#feed-own").addEventListener("click", () => {
    updateFeedButtons("own");
    loadFeed("own");
  });

  $("#sign-in-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    setStatus($("#auth-status"), "Signing in...");
    try {
      const { error } = await state.client.auth.signInWithPassword({
        email: $("#sign-in-email").value.trim(),
        password: $("#sign-in-password").value,
      });
      if (error) throw error;
      form.reset();
      toggleAccountPanel(false);
    } catch (error) {
      console.error("Sign-in failed.", error);
      setStatus($("#auth-status"), `Sign in failed: ${error.message}`, true);
    } finally {
      button.disabled = false;
    }
  });

  $("#sign-up-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    setStatus($("#auth-status"), "Creating your account...");
    try {
      const { data, error } = await state.client.auth.signUp({
        email: $("#sign-up-email").value.trim(),
        password: $("#sign-up-password").value,
        options: {
          data: {
            username: $("#sign-up-username").value.trim().toLowerCase(),
            display_name: $("#sign-up-display-name").value.trim(),
          },
          emailRedirectTo: `${window.location.origin}${window.location.pathname}`,
        },
      });
      if (error) throw error;
      form.reset();
      setStatus($("#auth-status"), data.session
        ? "Account created. You are signed in."
        : "Account created. Check your email to confirm the address before signing in.");
    } catch (error) {
      console.error("Account creation failed.", error);
      setStatus($("#auth-status"), `Could not create account: ${error.message}`, true);
    } finally {
      button.disabled = false;
    }
  });

  $("#sign-out-button").addEventListener("click", async () => {
    try {
      await stopLiveSession(true);
      const { error } = await state.client.auth.signOut();
      if (error) throw error;
      setStatus($("#auth-status"), "Signed out.");
    } catch (error) {
      setStatus($("#auth-status"), `Could not sign out: ${error.message}`, true);
    }
  });
  $("#video-post-form").addEventListener("submit", uploadVideo);
  $("#message-request-form").addEventListener("submit", startMessageRequest);
  $("#send-message-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const body = $("#reply-message").value.trim();
    if (!body || !state.activeConversation) return;
    const button = event.currentTarget.querySelector('button[type="submit"]');
    button.disabled = true;
    try {
      await sendMessage(state.activeConversation.id, body);
      $("#reply-message").value = "";
      await Promise.all([loadConversationMessages(), loadConversations()]);
    } catch (error) {
      console.error("The message could not be sent.", error);
      setStatus($("#message-status"), `Could not send message: ${error.message}`, true);
    } finally {
      button.disabled = false;
    }
  });
  $("#accept-request").addEventListener("click", acceptRequest);
  $("#block-user").addEventListener("click", () => {
    if (state.activeConversation) {
      const userId = state.activeConversation.user_one === state.user.id
        ? state.activeConversation.user_two
        : state.activeConversation.user_one;
      blockUser(userId, state.activeProfile?.username || "this creator");
    }
  });
  $("#report-user").addEventListener("click", () => {
    if (state.activeConversation) {
      const userId = state.activeConversation.user_one === state.user.id
        ? state.activeConversation.user_two
        : state.activeConversation.user_one;
      submitReport({ targetUserId: userId });
    }
  });
}

async function uploadVideo(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = $("#post-submit");
  const file = $("#post-video").files[0];
  if (!state.user || !state.profile) {
    setStatus($("#post-status"), "Sign in and finish account setup before posting.", true);
    return;
  }
  if (!file) {
    setStatus($("#post-status"), "Choose an MP4 or WebM video file.", true);
    return;
  }
  const extension = file.name.split(".").pop().toLowerCase();
  if (!["mp4", "webm"].includes(extension) || !["video/mp4", "video/webm", ""].includes(file.type)) {
    setStatus($("#post-status"), "Only MP4 and WebM video files are supported.", true);
    return;
  }
  if (file.size === 0 || file.size > 100 * 1024 * 1024) {
    setStatus($("#post-status"), "Choose a non-empty video file that is 100 MB or smaller.", true);
    return;
  }

  submit.disabled = true;
  setStatus($("#post-status"), "Uploading video...");
  let uploadedPath = "";
  try {
    const path = `${state.user.id}/${crypto.randomUUID()}.${extension}`;
    const contentType = file.type || (extension === "mp4" ? "video/mp4" : "video/webm");
    const { error: uploadError } = await state.client.storage.from("videos").upload(path, file, {
      cacheControl: "3600",
      contentType,
      upsert: false,
    });
    if (uploadError) throw uploadError;
    uploadedPath = path;

    const title = $("#post-title").value.trim();
    const caption = $("#post-caption").value.trim();
    const visibility = $("#post-visibility").value;
    const { error: insertError } = await state.client.from("videos").insert({
      creator_id: state.user.id,
      title,
      caption,
      storage_path: path,
      visibility,
    });
    if (insertError) {
      const { error: cleanupError } = await state.client.storage.from("videos").remove([path]);
      if (cleanupError) {
        console.error("An uploaded video could not be removed after its post failed.", cleanupError);
        throw new Error(`${insertError.message} The uploaded file also could not be cleaned up: ${cleanupError.message}`);
      }
      uploadedPath = "";
      throw insertError;
    }
    uploadedPath = "";
    form.reset();
    setStatus($("#post-status"), "Video posted.");
    updateFeedButtons(visibility === "private" ? "own" : "public");
    await loadFeed(visibility === "private" ? "own" : "public");
  } catch (error) {
    if (uploadedPath) {
      console.error("A video file remains in storage because the post could not be saved.", uploadedPath);
    }
    console.error("Video upload failed.", error);
    setStatus($("#post-status"), `Could not post video: ${error.message}`, true);
  } finally {
    submit.disabled = false;
  }
}

async function initialize() {
  setAuthFormsEnabled(false);
  $("#feed-own").hidden = true;
  $("#feed-own").disabled = true;
  try {
    const response = await fetch("./supabase-config.json", { cache: "no-store" });
    if (!response.ok) throw new Error(`Could not read Supabase configuration (HTTP ${response.status}).`);
    const config = await response.json();
    if (!config.supabaseUrl || !config.supabaseKey) {
      setStatus($("#backend-status"), "Community accounts and uploads are not connected. Add the public Supabase URL and publishable key to supabase-config.json, apply the database migration, and configure allowed redirect URLs.");
      setStatus($("#auth-status"), "Sign in and account creation are unavailable until Supabase is configured.");
      setFeedEmpty("Community videos will appear when Supabase is configured.");
      loadConversations();
      loadBlockedUsers();
      $("#message-request-form").hidden = true;
      return;
    }

    const projectUrl = new URL(config.supabaseUrl);
    if (projectUrl.protocol !== "https:" || !projectUrl.hostname || !isPublicSupabaseKey(config.supabaseKey)) {
      throw new Error("Use an HTTPS Supabase project URL and a public publishable or legacy anon key. Secret and service-role keys are rejected.");
    }

    const sdk = await loadSupabaseSdk();
    state.client = sdk.createClient(projectUrl.href.replace(/\/$/, ""), config.supabaseKey, {
      auth: { autoRefreshToken: true, persistSession: true, detectSessionInUrl: true },
    });
    liveState.roomRefreshTimer = window.setInterval(() => {
      if (state.view === "discover") void loadLiveRooms();
    }, 30_000);
    setAuthFormsEnabled(true);
    state.client.auth.onAuthStateChange((_event, session) => {
      window.setTimeout(() => {
        const update = session?.user ? setSignedInUi(session.user) : setSignedOutUi();
        Promise.resolve(update).catch((error) => {
          console.error("The signed-in account view could not be updated.", error);
          setStatus($("#auth-status"), `Could not load your account: ${error.message}`, true);
        });
      }, 0);
    });

    const { data, error } = await state.client.auth.getSession();
    if (error) throw error;
    if (data.session?.user) await setSignedInUi(data.session.user);
    else setSignedOutUi();
  } catch (error) {
    console.error("Supabase could not be initialized.", error);
    setAuthFormsEnabled(false);
    setStatus($("#backend-status"), `Community services are unavailable: ${error.message}`, true);
    setStatus($("#auth-status"), "Account access is unavailable until Supabase is configured correctly.", true);
    setFeedEmpty("The community service could not be initialized.");
    setStatus($("#message-status"), "Messaging is unavailable until the community service is connected.", true);
    loadConversations();
    loadBlockedUsers();
    $("#message-request-form").hidden = true;
  }
}

bindEvents();
loadFeedPreferences();
updateFeedButtons("public");
showAuthMode("sign-in");
initialize();

const $ = (selector) => document.querySelector(selector);
const state = {
  client: null,
  user: null,
  profile: null,
  activeConversation: null,
  activeProfile: null,
  activeChannel: null,
  feedMode: "public",
  view: "studio",
  studioVisibility: null,
  feedRequestId: 0,
  conversationLoadId: 0,
  blockedLoadId: 0,
  messageLoadId: 0,
};

const supabaseScript = {
  src: "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.121.0/dist/umd/supabase.js",
  integrity: "sha384-8iyj9fdzaHyaEbnrpV+/XO7DfQDpyCLUCXjvf8ZUSCdo2V6Tl2aFEkgp+PKsaN+p",
};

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

function setSignedOutUi() {
  closeActiveChannel();
  state.activeConversation = null;
  state.activeProfile = null;
  state.user = null;
  state.profile = null;
  state.feedMode = "public";
  updateFeedButtons("public");
  $("#account-button").textContent = "Sign in";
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
}

async function setSignedInUi(user) {
  const accountChanged = state.user && state.user.id !== user.id;
  if (accountChanged) {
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
  $("#auth-forms").hidden = true;
  $("#account-details").hidden = false;
  $("#video-post-form").hidden = true;
  $("#post-auth-hint").hidden = false;
  $("#post-auth-hint").textContent = "Setting up your creator profile...";
  $("#feed-following").disabled = true;
  $("#feed-own").hidden = true;
  $("#message-request-form").hidden = true;
  $("#account-button").textContent = state.profile ? `@${state.profile.username}` : "My account";

  const { data: profile, error } = await state.client
    .from("profiles")
    .select("id, username, display_name")
    .eq("id", user.id)
    .maybeSingle();
  if (state.user?.id !== user.id) return;

  if (error) {
    setStatus($("#auth-status"), `Signed in, but the profile could not be loaded: ${error.message}`, true);
    $("#account-name").textContent = user.email || "Account";
    $("#account-username").textContent = "";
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
  $("#account-name").textContent = profile.display_name;
  $("#account-username").textContent = `@${profile.username}`;
  $("#account-button").textContent = `@${profile.username}`;
  setStatus($("#auth-status"), "");
  setStatus($("#backend-status"), `Signed in as @${profile.username}. Upload MP4 or WebM videos up to 100 MB.`);
  setStatus($("#message-status"), "Choose a creator username to send a message request.");
  await Promise.all([loadFeed(state.feedMode), loadConversations(), loadBlockedUsers()]);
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
      .select("id, creator_id, title, caption, storage_path, visibility, created_at, creator:profiles!videos_creator_id_fkey(username, display_name), like_count:likes(count)")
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

    const videoIds = videos.map((item) => item.id);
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

    const resolved = await Promise.all(videos.map(async (item) => {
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
  const creator = video.creator || {};
  const creatorLink = makeButton(`@${creator.username || "creator"}`, "creator-link", () => {
    if (!state.user) {
      toggleAccountPanel(true);
      setStatus($("#auth-status"), "Sign in to message or follow a creator.");
      return;
    }
    $("#recipient-username").value = creator.username || "";
    setView("messages");
    $("#recipient-username").focus();
  });
  const title = document.createElement("h2");
  title.className = "video-card-title";
  title.textContent = video.title;
  creatorInfo.append(creatorLink, title);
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

  if (video.visibility === "public")   if (video.visibility === "public") {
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
      state.client.from("profiles").select("id, username, display_name").in("id", otherIds),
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
      name.textContent = profile ? `${profile.display_name} · @${profile.username}` : "Creator";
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
      .select("id, username, display_name")
      .in("id", blockedIds);
    if (profileError) throw profileError;
    if (requestId !== state.blockedLoadId || userId !== state.user?.id) return;
    const profileMap = new Map(profiles.map((profile) => [profile.id, profile]));
    blocks.forEach(({ blocked_id: blockedId }) => {
      const profile = profileMap.get(blockedId);
      const row = document.createElement("div");
      row.className = "blocked-item";
      const name = document.createElement("span");
      name.textContent = profile ? `@${profile.username}` : "Creator";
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
  $("#conversation-title").textContent = profile
    ? `${profile.display_name} · @${profile.username}${isPending ? " · Message request" : ""}`
    : `Conversation${isPending ? " · Message request" : ""}`;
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
      .select("id, username, display_name")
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
  });
  navButtons.messages.addEventListener("click", () => {
    setView("messages");
    loadConversations();
  });

  $("#account-button").addEventListener("click", () => toggleAccountPanel());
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
updateFeedButtons("public");
showAuthMode("sign-in");
initialize();

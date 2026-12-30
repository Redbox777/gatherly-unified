const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");

const root = path.join(__dirname, "..");
const app = fs.readFileSync(path.join(root, "App.js"), "utf8");
const friends = fs.readFileSync(path.join(root, "src/screens/FriendsScreen.js"), "utf8");
const messages = fs.readFileSync(path.join(root, "src/screens/MessagesScreen.js"), "utf8");
const redesign = fs.readFileSync(path.join(root, "src/screens/MavikaRedesignPreview.js"), "utf8");
const ui = fs.readFileSync(path.join(root, "src/components/MavikaUI.js"), "utf8");
const api = fs.readFileSync(path.join(root, "src/services/MavikaApi.js"), "utf8");

assert(friends.includes("getOrCreateGuestProfile()"), "Friends must bootstrap a test guest profile without showing mandatory auth.");
assert(friends.includes("Тестовый гостевой режим"), "Friends must present the temporary guest-mode state.");
assert(messages.includes("getOrCreateGuestProfile()"), "Messaging must initialize a guest identity when opened first.");
assert(api.includes('request("/mavika/auth/guest", { method: "POST" })'), "Mobile API must use the gated guest endpoint.");
assert(friends.includes("Modal") && friends.includes("profilePreview"), "Friends screen must expose a full profile preview modal.");
assert(friends.includes("sendFriendRequestFromPreview"), "A searched profile must support sending a friend request.");
assert(friends.includes('setProfilePreview({ ...item, mavika_id: id })'), "Friend list entries must open the profile preview.");
assert(friends.includes("profilePreview?.mavika_id"), "Profile preview must display the stable MAVIKA ID.");
assert(messages.includes("Modal") && messages.includes("profilePreview"), "Messages screen must expose a full contact card.");
assert(messages.includes("openPeerProfile(selected?.peerMavikaId)"), "The active chat header must open the peer profile.");
assert(messages.includes("setProfilePreview(friend)"), "The new conversation picker must open a profile card.");
assert(messages.includes("startConversation(peer)"), "The profile card must provide a route into the direct conversation.");
assert(redesign.includes('onOpenModule?.("tasks")'), "The redesign task catalogue entry must open the existing working task module.");
assert(redesign.includes('onOpenModule?.("notes")'), "The redesign notes catalogue entry must open the existing working notes module.");
assert(app.includes('setActiveTab(moduleKey); setShowRedesignPreview(false);'), "Opening a personal module must close the preview and route to the real app tab.");
assert(messages.includes("friend.display_name || friend.username || friend.mavika_id"), "Contact rows must prefer a display name and safely fall back to MAVIKA ID.");
for (const iconName of ["profile", "previous", "messages", "send", "shield"]) {
  assert(ui.includes(iconName + ":"), "Expected registered icon is missing: " + iconName);
}
for (const source of [friends, messages]) {
  assert(!source.includes('name="user"') && !source.includes('name="close"'), "Screens must not reference unregistered icon aliases.");
}
process.stdout.write("MAVIKA block 1 contact-card smoke test passed.\\n");

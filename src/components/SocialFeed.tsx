interface Post {
  id: number;
  platform: "x" | "reddit";
  author: string;
  content: string;
  url: string;
  posted_at: string;
}

interface Props {
  posts: Post[];
}

export default function SocialFeed({ posts }: Props) {
  const xPosts = posts.filter((p) => p.platform === "x");
  const redditPosts = posts.filter((p) => p.platform === "reddit");

  function timeAgo(dateStr: string) {
    const diff = Date.now() - new Date(dateStr).getTime();
    const hours = Math.floor(diff / (1000 * 60 * 60));
    if (hours < 1) return "just now";
    if (hours < 24) return `${hours}h ago`;
    return `${Math.floor(hours / 24)}d ago`;
  }

  return (
    <div className="card-section border-gray-500">
      <h3 className="label-text text-gray-400 mb-3">Social Feed</h3>
      {posts.length > 0 ? (
        <div className="space-y-4">
          {xPosts.length > 0 && (
            <div>
              <p className="text-xs text-gray-500 font-bold mb-2">X (Twitter)</p>
              <div className="space-y-2">
                {xPosts.map((post) => (
                  <a key={post.id} href={post.url} target="_blank" rel="noopener noreferrer" className="block bg-ufc-black rounded p-3 hover:bg-ufc-border/30 transition-colors">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-white text-sm font-bold">@{post.author}</span>
                      <span className="text-gray-600 text-xs">{timeAgo(post.posted_at)}</span>
                    </div>
                    <p className="text-gray-400 text-sm">{post.content}</p>
                  </a>
                ))}
              </div>
            </div>
          )}
          {redditPosts.length > 0 && (
            <div>
              <p className="text-xs text-gray-500 font-bold mb-2">Reddit</p>
              <div className="space-y-2">
                {redditPosts.map((post) => (
                  <a key={post.id} href={post.url} target="_blank" rel="noopener noreferrer" className="block bg-ufc-black rounded p-3 hover:bg-ufc-border/30 transition-colors">
                    <div className="flex justify-between items-center mb-1">
                      <span className="text-white text-sm font-bold">u/{post.author}</span>
                      <span className="text-gray-600 text-xs">{timeAgo(post.posted_at)}</span>
                    </div>
                    <p className="text-gray-400 text-sm">{post.content}</p>
                  </a>
                ))}
              </div>
            </div>
          )}
        </div>
      ) : (
        <p className="text-gray-600 text-sm">No social posts fetched yet.</p>
      )}
    </div>
  );
}

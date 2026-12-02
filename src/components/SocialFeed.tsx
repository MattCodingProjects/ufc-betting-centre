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

function timeAgo(dateStr: string) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const hours = Math.floor(diff / (1000 * 60 * 60));
  if (hours < 1) return "JUST NOW";
  if (hours < 24) return `${hours}H AGO`;
  return `${Math.floor(hours / 24)}D AGO`;
}

export default function SocialFeed({ posts }: Props) {
  if (posts.length === 0) {
    return (
      <p className="font-mono text-label-md text-ufc-gray-2">
        NO SOCIAL POSTS FETCHED YET.
      </p>
    );
  }

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
      {posts.map((post) => {
        const handle =
          post.platform === "x" ? `@${post.author}` : `r/${post.author}`;
        const platformLabel = post.platform === "x" ? "X" : "REDDIT";
        return (
          <a
            key={post.id}
            href={post.url}
            target="_blank"
            rel="noopener noreferrer"
            className="block border border-ufc-border bg-ufc-dark p-3 hover:border-ufc-red transition-colors duration-fast ease-mech"
          >
            <div className="flex flex-wrap justify-between gap-x-3 font-mono text-label-sm">
              <span className="text-white">{handle}</span>
              <span className="text-ufc-gray-2">
                {platformLabel} · {timeAgo(post.posted_at)}
              </span>
            </div>
            <p className="font-mono text-mono-data tabular-nums text-ufc-gray-1 mt-2">
              {post.content}
            </p>
          </a>
        );
      })}
    </div>
  );
}

// Preserve path, query and hash (hash never reaches the server) through login.
location.replace("/login?next=" + encodeURIComponent(location.pathname + location.search + location.hash));

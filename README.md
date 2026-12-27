# Industry news brief

Reads the news feeds you choose every weekday and builds one short front page: the stories that match your topics, sorted, with repeats merged.

It is one JavaScript file with no packages and no AI key, and it runs free on GitHub Actions.

## Use it

Edit `feeds.json` to set your topics, their words and your feeds. Then, with Node 20 or newer, run:

```
node brief.mjs
```

Open `site/index.html`. Every edition is also saved in `site/editions/` as a page and as Markdown you can paste into an email or chat.

## Put it online

1. Push this folder to a public GitHub repo. GitHub Pages needs a paid plan for private repos.
2. In the repo, open Settings, then Pages, and set the source to "GitHub Actions".
3. Open the Actions tab and run the workflow once.

## How stories are picked

- A topic word in the headline counts for 3 points and in the summary for 1. A story needs at least 2 points.
- Newer stories and stories covered by several sources rank higher.
- One source can have at most 3 stories.
- In a quiet week it looks back up to 10 days, and the page says how far it looked.

Only headlines and links are published. Summaries are used for sorting and never shown.

Run the tests with `node --test`.

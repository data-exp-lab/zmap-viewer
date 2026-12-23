# Releases

A release is a commit on `main` with a version tag, such as `v0.1.0`. Nothing is published from the tag: it names the version that hosts running the [Docker deployment](deployment.md) should check out. The public site does not follow releases; it is rebuilt on every push to `main`.

## Where the version is

The viewer, the desktop app and the Python package share one version, the tag without its `v`:

| Part | Files |
|---|---|
| Viewer | `package.json`, `package-lock.json` |
| Desktop app | `desktop/package.json`, `desktop/package-lock.json` |
| Python package | `python/pyproject.toml`, `python/uv.lock` |

The packages in `packages/` keep their own versions and are not changed for a release. They depend on each other at exact versions, so changing one means updating every `package.json` that lists it.

## Making a release

1. On a branch from an up-to-date `main`, set the version. These commands update the lock files too, and do not commit or tag:

   ```bash
   git switch main
   git pull
   git switch -c prep-vX.Y.Z

   npm version X.Y.Z --no-git-tag-version
   (cd desktop && npm version X.Y.Z --no-git-tag-version)
   (cd python && uv version --no-sync X.Y.Z)
   ```

   npm stops with "Version not changed" if a part is already at that version.

2. Check that `git diff` shows only version changes, then commit, push and open a pull request:

   ```bash
   git commit -am "Set version to X.Y.Z"
   git push -u origin prep-vX.Y.Z
   ```

3. After it is merged and CI has passed on `main`, tag the merged commit and push the tag:

   ```bash
   git switch main
   git pull
   git tag -a vX.Y.Z -m "vX.Y.Z"
   git push origin vX.Y.Z
   ```

4. Update the hosts: see [Updating](deployment.md#updating).

Do not move a tag once it is pushed, because hosts may already have it. Fix the problem on `main` and release the next version.

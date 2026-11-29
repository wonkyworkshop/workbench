# Release process

Workbench uses semantic versions and publishes equivalent releases from
Forgejo and GitHub. A tag pushed to either host publishes an image to that
host's container registry and creates or updates the corresponding release.

## Prepare a release

1. Decide the next semantic version. Use a prerelease such as `0.3.0-rc.1` when
   appropriate. Build metadata (`+...`) is not supported because it is not
   valid in a Docker image tag.
2. Move the relevant entries from `Unreleased` in `CHANGELOG.md` to a dated
   `## [x.y.z] - YYYY-MM-DD` section. Include operator-visible migration,
   backup, security, and compatibility information.
3. Update the comparison links at the bottom of the changelog.
4. Update both package files without creating a tag:

   ```sh
   npm version 0.3.0 --no-git-tag-version
   ```

5. Run the release gate and normal checks:

   ```sh
   node scripts/validate-release.mjs v0.3.0
   npm test
   npm run build
   ```

6. Commit the version and changelog, then create an annotated tag on that
   commit:

   ```sh
   git tag -a v0.3.0 -m "Workbench v0.3.0"
   git push origin main
   git push origin v0.3.0
   ```

Push the same commit and tag to the GitHub and Forgejo remotes when both
release channels should be updated.

## Automated publishing

Both release workflows:

- reject malformed tags and mismatches between the tag, `package.json`,
  `package-lock.json`, and `CHANGELOG.md`;
- install from the lockfile, run tests, and build the production bundle;
- build an image with source revision and OCI metadata;
- publish the exact version tag;
- additionally publish major, major/minor, and `latest` tags for stable
  releases;
- generate release notes from the reviewed changelog section;
- create or update a release on the host that ran the workflow.

Prereleases publish only their exact image tag and are marked as prereleases.

Forgejo publishes to its package registry and requires the `WORKFLOW_TOKEN`
secret described in [Development](development.md#forgejo-configuration).
GitHub publishes to `ghcr.io/wonkyworkshop/workbench` using the workflow's
short-lived `GITHUB_TOKEN`.

## GitHub repository setup

After creating the public repository:

1. In **Settings → Actions → General**, allow GitHub Actions and set workflow
   permissions to read and write so releases and packages can be published.
2. In **Settings → Code security**, enable private vulnerability reporting so
   the link in `SECURITY.md` and the issue chooser works.
3. After the first GHCR publish, set the `workbench` package visibility to
   public and confirm it is linked to this repository.
4. Protect `main` and require the **Test and build** check before merging.
5. Confirm Dependabot has permission to open npm and GitHub Actions update pull
   requests.
6. In **Settings → Pages**, select **GitHub Actions** as the deployment source.
   Changes under `hosted-pages/` on `main` will then deploy the project site;
   the workflow can also be started manually.

## Verify a release

After each workflow completes:

1. Confirm the release notes match the intended changelog section.
2. Confirm the image has the expected tags and OCI source/revision labels.
3. Pull the exact version, start it with a temporary volume, and complete
   first-run setup.
4. Verify the version and source commit under Settings & About.
5. For an upgrade release, restore a representative backup and verify recent
   notebooks and several attachment types.

Do not move or recreate an existing version tag after publication. Correct a
bad release with a new patch version.

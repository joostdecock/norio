#!/usr/bin/env bash
#
# This script will build the .rpm package
# to add the morio RPM repository to a system.

# Source config variables
source config/cli.sh

# Ensure artifacts folder
OUTPUT_DIR="$MORIO_GIT_ROOT/local/artifacts/morio-repo/rpm"
mkdir -p $OUTPUT_DIR

# Check channel/component/environment
if [[ "$1" == "stable" || "$1" == "canary" || "$1" == "testing" ]]; then
  CHANNEL=$1
  echo "Building morio-repo.rpm package for $1 (channel = $CHANNEL)"
else
  echo "Invalid distribution channel. Please specify one of: stable, canary, testing."
  exit 1
fi

# Set up rpmbuild working tree
RPM_BUILD_ROOT="$MORIO_GIT_ROOT/build-context-rpm"
sudo rm -rf $RPM_BUILD_ROOT
mkdir -p $RPM_BUILD_ROOT/{SPECS,SOURCES,BUILD,RPMS,SRPMS}

# Assemble the file tree
FILES_DIR="$RPM_BUILD_ROOT/SOURCES/morio-repo-${MORIO_VERSION}"
mkdir -p $FILES_DIR
cp -R $MORIO_GIT_ROOT/pkgs/morio-repo/rpm/* $FILES_DIR
rm -f $FILES_DIR/morio-repo.spec

# Update version/channel in various files
sed -i "s/__MORIO_VERSION__/${MORIO_VERSION}/g" $FILES_DIR/etc/yum.repos.d/morio.repo
sed -i "s/__MORIO_CHANNEL__/${CHANNEL}/g" $FILES_DIR/etc/yum.repos.d/morio.repo

# Copy and update spec file
cp $MORIO_GIT_ROOT/pkgs/morio-repo/rpm/morio-repo.spec $RPM_BUILD_ROOT/SPECS/
sed -i "s/__MORIO_VERSION__/${MORIO_VERSION}/g" $RPM_BUILD_ROOT/SPECS/morio-repo.spec

# Create the source tarball
tar czf $RPM_BUILD_ROOT/SOURCES/morio-repo-${MORIO_VERSION}.tar.gz \
  -C $RPM_BUILD_ROOT/SOURCES \
  morio-repo-${MORIO_VERSION}

# Build the package
rpmbuild -bb \
  --target noarch-linux \
  --define "_topdir $RPM_BUILD_ROOT" \
  $RPM_BUILD_ROOT/SPECS/morio-repo.spec

if [ $? -eq 0 ]
then
  find $RPM_BUILD_ROOT/RPMS/noarch -name "*.rpm" -exec mv {} $OUTPUT_DIR/ \;
  echo "Successfully built the morio-repo.rpm package"
else
  echo "Failed to build the morio-repo.rpm package"
  exit 1
fi

sudo rm -rf $RPM_BUILD_ROOT

echo ""
echo "✓ RPM created successfully!"
echo "  Location: ${OUTPUT_DIR}/"
echo ""

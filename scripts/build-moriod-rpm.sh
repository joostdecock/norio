#!/usr/bin/env bash
#
# This script will build the .rpm package for moriod
# It is created for a CI environment, but should also run fine
# on a system that supports rpmbuild (or a Debian-based system
# with the rpm and librpmbuild9 packages installed)
#

# Source config variables
source config/cli.sh

# Ensure artifacts folder
OUTPUT_DIR="$MORIO_GIT_ROOT/local/artifacts/moriod/rpm"
mkdir -p $OUTPUT_DIR

# Check channel/component/environment
if [[ "$1" == "stable" || "$1" == "canary" || "$1" == "testing" ]]; then
  CHANNEL=$1
  if [[ "$1" == "stable" ]]; then
    MORIO_CONTAINER_TAG="v$MORIO_VERSION"
  else
    MORIO_CONTAINER_TAG="v$MORIO_VERSION-$CHANNEL"
  fi
  echo "Building moriod.rpm package: $MORIO_FULL_VERSION (channel = $CHANNEL)"
else
  echo "Invalid distribution channel. Please specify one of: stable, canary, testing."
  exit 1
fi

# Set up rpmbuild working tree
RPM_BUILD_ROOT="$MORIO_GIT_ROOT/build-context-rpm"
sudo rm -rf $RPM_BUILD_ROOT
mkdir -p $RPM_BUILD_ROOT/{SPECS,SOURCES,BUILD,RPMS,SRPMS}

# Assemble the file tree
FILES_DIR="$RPM_BUILD_ROOT/SOURCES/moriod-${MORIO_VERSION}"
mkdir -p $FILES_DIR
cp -R $MORIO_GIT_ROOT/pkgs/moriod/* $FILES_DIR
rm -rf $FILES_DIR/DEBIAN
rm $FILES_DIR/moriod.spec
find $FILES_DIR -name ".gitkeep" -delete

# Update version in various files
sed -i "s/__MORIO_VERSION__/${MORIO_VERSION}/g" $FILES_DIR/etc/morio/moriod/version
sed -i "s/__MORIO_CONTAINER_TAG__/${MORIO_CONTAINER_TAG}/g" $FILES_DIR/etc/morio/moriod/channel.env
sed -i "s/__MORIO_RELEASE_CHANNEL__/${CHANNEL}/g" $FILES_DIR/etc/morio/moriod/channel.env

# Copy and update spec file
cp $MORIO_GIT_ROOT/pkgs/moriod/moriod.spec $RPM_BUILD_ROOT/SPECS/
sed -i "s/__MORIO_VERSION__/${MORIO_VERSION}/g" $RPM_BUILD_ROOT/SPECS/moriod.spec
sed -i "s/__MORIO_CONTAINER_TAG__/${MORIO_CONTAINER_TAG}/g" $RPM_BUILD_ROOT/SPECS/moriod.spec
sed -i "s/__MORIO_RELEASE_CHANNEL__/${CHANNEL}/g" $RPM_BUILD_ROOT/SPECS/moriod.spec

# Create the source tarball
tar czf $RPM_BUILD_ROOT/SOURCES/moriod-${MORIO_VERSION}.tar.gz \
  -C $RPM_BUILD_ROOT/SOURCES \
  moriod-${MORIO_VERSION}

# Build the package
rpmbuild -bb \
  --target x86_64-linux \
  --define "_topdir $RPM_BUILD_ROOT" \
  $RPM_BUILD_ROOT/SPECS/moriod.spec

if [ $? -eq 0 ]
then
  find $RPM_BUILD_ROOT/RPMS/x86_64 -name "*.rpm" -exec mv {} $OUTPUT_DIR/ \;
  echo "Successfully built the moriod.rpm package"
else
  echo "Failed to build the moriod.rpm package"
  exit 1
fi

sudo rm -rf $RPM_BUILD_ROOT

echo ""
echo "✓ RPM created successfully!"
echo "  Location: ${OUTPUT_DIR}/"
echo ""

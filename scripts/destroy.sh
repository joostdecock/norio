#!/usr/bin/env bash
# Sounce config variables
source config/cli.sh

echo "Removing all morio containers..."
# Get all container names starting with morio-
CONTAINERS=$(docker ps -a --filter "name=morio-*" --format "{{.Names}}")
if [ -z "$CONTAINERS" ]; then
  echo "No morio containers found to stop."
else
  for CONTAINER in $CONTAINERS; do
    echo "Stopping $CONTAINER..."
    docker rm -f "$CONTAINER"
  done
  echo "All morio containers have been removed."
fi

#docker network rm morionet
sudo rm -rf ${MORIO_GIT_ROOT}/data/* &> /dev/null
# Also remove auto-generated files
rm -f ${MORIO_GIT_ROOT}/clients/linux/etc/morio/audit/config-template.yml &> /dev/null
rm -f ${MORIO_GIT_ROOT}/clients/linux/etc/morio/logs/config-template.yml &> /dev/null
rm -f ${MORIO_GIT_ROOT}/clients/linux/etc/morio/metrics/config-template.yml &> /dev/null

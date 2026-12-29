#!/bin/bash
# Compiles one Swift file for Apple silicon: compile.sh <source.swift> <output>
set -euo pipefail
swiftc -O -swift-version 5 -target arm64-apple-macos14.0 "$1" -o "$2"

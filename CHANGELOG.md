# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/) and
[Semantic Versioning](https://semver.org/).

## [1.0.0] - Unreleased

### Added

- Mac app and installer with settings shared by all users of the Mac
- Frame from a Xiaomi camera every 30 seconds or on demand, kept in memory only
- Version and build time in the app menu
- Menu bar icon: watching continues after the window is closed
- Optional build that saves a photo when a space is found (`npm run build:dev`)
- Automatic detection of parked cars, their row and free spaces
- Sound after every check that finds a free space
- Error when the camera does not respond within 10 seconds
- Wakes the camera for each check and puts it back to sleep

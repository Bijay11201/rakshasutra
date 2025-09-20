#!/bin/bash

# Initialize Git repository
git init

# Add all files
git add .

# Commit with message
git commit -m "Initial commit"

# Add remote (replace with your actual GitHub URL if different)
git remote add origin https://github.com/Bijay11201/rakshasutra.git

# Push to GitHub
git push -u origin main

#!/bin/bash

# Lockstep Chat Startup Script
# Launches both server and client simultaneously

echo "================================================"
echo "          Lockstep Chat - Starting              "
echo "================================================"
echo ""

# Check if node is installed
if ! command -v node &> /dev/null; then
    echo "Error: Node.js is not installed"
    echo "Please install Node.js from https://nodejs.org/"
    exit 1
fi

# Check if npm is installed
if ! command -v npm &> /dev/null; then
    echo "Error: npm is not installed"
    exit 1
fi

# Function to cleanup on exit
cleanup() {
    echo ""
    echo "Shutting down Lockstep Chat..."
    kill $(jobs -p) 2>/dev/null
    exit 0
}

# Trap SIGINT (Ctrl+C) to cleanup
trap cleanup SIGINT

# Install dependencies if needed
echo "Checking server dependencies..."
cd server
if [ ! -d "node_modules" ]; then
    echo "Installing server dependencies..."
    npm install
fi

echo "Checking client dependencies..."
cd ../client
if [ ! -d "node_modules" ]; then
    echo "Installing client dependencies..."
    npm install
fi

# Start server in background
echo ""
echo "Starting server on port 3001..."
cd ../server
npm start &
SERVER_PID=$!

# Wait a moment for server to start
sleep 2

# Start client
echo "Starting client on port 3000..."
cd ../client
npm start &
CLIENT_PID=$!

echo ""
echo "================================================"
echo "     Lockstep Chat is running!                 "
echo "================================================"
echo ""
echo "Server: http://localhost:3001"
echo "Client: http://localhost:3000"
echo ""
echo "Press Ctrl+C to stop both server and client"
echo ""

# Wait for processes
wait $SERVER_PID $CLIENT_PID
